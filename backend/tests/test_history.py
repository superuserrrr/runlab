import asyncio
import os
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from runlab import analytics, auth, garmin, main, store
from runlab.main import app


def summary(activity_id=11, kind="trail_running", timestamp="2025-08-31 10:30:00"):
    return {"activityId": activity_id, "activityName": "La sierra", "activityType": {"typeKey": kind},
            "startTimeLocal": timestamp, "startTimeGMT": "2025-08-31 08:30:00", "distance": 5010,
            "duration": 1478.2, "elevationGain": 122, "averageHR": 150, "fastestSplit_5000": 1470.4}


class HistoryTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        database = patch.object(store, "DB", Path(directory.name) / "runlab.sqlite3")
        database.start()
        self.addCleanup(database.stop)
        self.addCleanup(setattr, garmin, "cached_token", None)
        store.initialize()

    def test_garmin_connect_and_sync(self):
        requests = []
        first_page = [summary(activity_id=i) for i in range(1, 100)]
        second_page = [summary(100, "cycling")]
        def handler(request):
            requests.append(request)
            if request.url.path == garmin.TOKEN:
                self.assertEqual(request.headers["Authorization"], "ApiKey test-fixture-key")
                return httpx.Response(200, text="garmin-bearer-fixture")
            self.assertEqual(request.headers["Authorization"], "Bearer garmin-bearer-fixture")
            self.assertEqual(request.url.params["activityType"], "running")
            self.assertEqual(request.url.host, "personal.connectapi.garmin.com")
            if request.url.params["limit"] == "1":
                return httpx.Response(200, json=first_page[:1])
            return httpx.Response(200, json=second_page if request.url.params["start"] == "99" else first_page)

        transport = httpx.MockTransport(handler)
        garmin.connect("test-fixture-key", transport)
        self.assertEqual(os.stat(garmin.key_file()).st_mode & 0o777, 0o600)
        result = garmin.sync(transport=transport)
        self.assertEqual((result["added"], result["skipped"]), (99, 1))
        self.assertNotIn("startDate", requests[-2].url.params)
        result = garmin.sync(transport=transport)
        self.assertEqual(result["unchanged"], 99)
        self.assertIn("startDate", requests[-2].url.params)
        with store.connection() as conn:
            runs = store.runs(conn)
        self.assertEqual(runs[0]["surface"], "trail")
        self.assertEqual(runs[0]["bests"], {"5000": 1470.4})
        self.assertNotIn("averageHR", runs[0])

    def test_check_garmin_uses_running_permission_without_importing(self):
        requests = []

        def handler(request):
            requests.append(request)
            if request.url.path == garmin.TOKEN:
                self.assertEqual(request.headers["Authorization"], "ApiKey test-garmin-key")
                return httpx.Response(200, text="valid-token")
            self.assertEqual(request.headers["Authorization"], "Bearer valid-token")
            self.assertEqual(request.url.params["activityType"], "running")
            self.assertEqual(request.url.params["limit"], "1")
            return httpx.Response(200, json=[])

        transport = httpx.MockTransport(handler)
        verify = garmin.verify
        with patch.dict(os.environ, {"GARMIN_PERSONAL_API_KEY": "test-garmin-key"}):
            with patch.object(garmin, "verify", lambda: verify(transport=transport)):
                with TestClient(app) as client:
                    response = client.post("/api/garmin/check")
                    self.assertEqual(response.status_code, 200)
                    status = client.get("/api/status").json()
                    self.assertEqual(status["garmin_verified"], response.json()["verified"])
                    self.assertEqual(status["count"], 0)
                    self.assertIsNone(status["last_sync"])
        self.assertEqual(len(requests), 2)

    def test_running_vo2_history_extends_a_previous_database(self):
        run = summary(11, timestamp="2025-08-31 10:30:00")
        with store.connection() as conn:
            store.upsert(conn, [garmin.api_run(run)])
            conn.execute("DROP INDEX run_vo2_day")
            conn.execute("ALTER TABLE runs DROP COLUMN vo2_max")

        pages = [
            {**run, "vO2MaxValue": 46.8, "averageHR": 150, "maxHR": 169},
            {**summary(12, kind="cycling"), "vO2MaxValue": 70},
            {**summary(13, timestamp="2025-09-02 10:30:00"), "vO2MaxValue": 0},
            {**summary(14, timestamp="2025-09-03 10:30:00"), "vO2MaxValue": True},
        ]

        def handler(request):
            if request.url.path == garmin.TOKEN:
                return httpx.Response(200, text="valid-token")
            self.assertEqual(request.url.params["activityType"], "running")
            return httpx.Response(200, json=pages)

        with TestClient(app) as client:
            self.assertEqual(client.get("/api/vo2-max").json(), [])
            with patch.dict(os.environ, {"GARMIN_PERSONAL_API_KEY": "test-key"}):
                result = garmin.sync(full=True, transport=httpx.MockTransport(handler))
                self.assertEqual((result["added"], result["updated"], result["skipped"]), (2, 1, 1))
            with store.connection() as conn:
                store.upsert(conn, [garmin.api_run(run)])
            estimates = client.get("/api/vo2-max").json()
            self.assertEqual(len(estimates), 1)
            self.assertEqual(estimates[0]["id"], 1)
            self.assertEqual(estimates[0]["vo2_max"], 46.8)
            self.assertNotIn("averageHR", estimates[0])
            self.assertNotIn("maxHR", estimates[0])
            self.assertEqual(client.get("/api/activities/1").json()["vo2_max"], 46.8)
            self.assertEqual(len(client.get("/api/vo2-max?example=true").json()), 24)

    def test_password_protects_data_and_garmin_over_http(self):
        with patch.object(auth, "access", auth.LocalAccess("test-local-password")):
            with TestClient(app) as client:
                self.assertEqual(client.get("/api/auth").json(), {"enabled": True, "authenticated": False})
                self.assertEqual(client.get("/api/backup").status_code, 401)
                self.assertEqual(client.get("/api/vo2-max").status_code, 401)
                self.assertEqual(client.post("/api/garmin/check").status_code, 401)
                self.assertEqual(client.get("/api/ping").status_code, 200)
                credentials = {"password": "test-local-password"}
                self.assertEqual(client.post("/api/auth/login", json=credentials,
                                             headers={"Origin": "http://testserver.other"}).status_code, 403)
                self.assertEqual(client.post("/api/auth/login", json={"password": "wrong"}).status_code, 401)
                response = client.post("/api/auth/login", json=credentials)
                cookie = response.headers["Set-Cookie"]
                self.assertIn("HttpOnly", cookie)
                self.assertIn("SameSite=strict", cookie)
                self.assertNotIn("Secure", cookie)
                self.assertEqual(client.get("/api/status").status_code, 200)
                self.assertEqual(client.post("/api/auth/logout").status_code, 200)
                self.assertEqual(client.get("/api/status").status_code, 401)
                self.assertEqual(client.get("/api/status", auth=("runlab", "test-local-password")).status_code, 200)

            with TestClient(app, base_url="https://testserver") as client:
                response = client.post("/api/auth/login", json=credentials)
                self.assertIn("Secure", response.headers["Set-Cookie"])
                self.assertEqual(client.get("/api/status").status_code, 200)

    def test_password_limits_repeated_failures(self):
        with patch.object(auth, "access", auth.LocalAccess("test-local-password")):
            with TestClient(app) as client:
                for _ in range(auth.MAX_ATTEMPTS):
                    self.assertEqual(client.post("/api/auth/login", json={"password": "wrong"}).status_code, 401)
                response = client.post("/api/auth/login", json={"password": "wrong"})
                self.assertEqual(response.status_code, 429)
                self.assertEqual(response.headers["Retry-After"], str(auth.RETRY_SECONDS))

    def test_https_reverse_proxy_marks_the_session_cookie_secure(self):
        proxy = "192.0.2.10"
        proxied_app = ProxyHeadersMiddleware(app, trusted_hosts=proxy)
        with patch.object(auth, "access", auth.LocalAccess("test-local-password")):
            with TestClient(proxied_app, client=(proxy, 50000)) as client:
                response = client.post("/api/auth/login", json={"password": "test-local-password"},
                                       headers={"X-Forwarded-Proto": "https", "X-Forwarded-For": "198.51.100.20"})
                self.assertEqual(response.status_code, 200)
                self.assertIn("Secure", response.headers["Set-Cookie"])

    def test_failed_page_leaves_checkpoint_unset(self):
        def handler(request):
            if request.url.path == garmin.TOKEN:
                return httpx.Response(200, text="garmin-token")
            if request.url.params["start"] == "0":
                return httpx.Response(200, json=[summary(activity_id=i) for i in range(1, 100)])
            return httpx.Response(429)
        with patch.dict(os.environ, {"GARMIN_PERSONAL_API_KEY": "test-key"}):
            with self.assertRaises(garmin.GarminError):
                garmin.sync(transport=httpx.MockTransport(handler))
        with store.connection() as conn:
            self.assertEqual(len(store.runs(conn)), 99)
            self.assertIsNone(store.setting(conn, "sync_day"))

    def test_unexpected_sync_failure_allows_a_retry(self):
        result = {"added": 1, "updated": 0, "unchanged": 0, "skipped": 0}
        with (patch.object(main, "sync_job", {"state": "idle"}),
              patch.object(garmin, "key", return_value="test-key"),
              patch.object(garmin, "sync", side_effect=[KeyError("internal field"), result]),
              TestClient(app) as client):
            with self.assertLogs("runlab", level="ERROR"):
                self.assertEqual(client.post("/api/sync").status_code, 202)
            failed = client.get("/api/sync").json()
            self.assertEqual(failed["state"], "error")
            self.assertNotIn("internal field", failed["error"])
            self.assertEqual(client.post("/api/sync").status_code, 202)
            self.assertEqual(client.get("/api/sync").json(), {"state": "done", "result": result})

    def test_scheduled_sync_continues_after_an_unexpected_failure(self):
        async def check_schedule():
            with (patch.object(main.asyncio, "sleep", side_effect=[None, None, asyncio.CancelledError]),
                  patch.object(garmin, "key", return_value="test-key"),
                  patch.object(garmin, "sync", side_effect=[KeyError("internal field"), {}]) as sync,
                  self.assertLogs("runlab", level="ERROR")):
                with self.assertRaises(asyncio.CancelledError):
                    await main.scheduled_sync(1)
                self.assertEqual(sync.call_count, 2)

        asyncio.run(check_schedule())

    def test_unexpected_parser_failure_keeps_the_batch_out_of_the_history(self):
        files = [("files", (name, b"fixture", "text/csv")) for name in ("one.csv", "two.csv")]
        parsed_run = garmin.api_run(summary())
        with TestClient(app) as client:
            with (patch.object(main, "file_runs", side_effect=[iter([parsed_run]), KeyError("internal field")]),
                  self.assertLogs("runlab", level="ERROR")):
                response = client.post("/api/import", files=files)
            self.assertEqual(response.status_code, 422)
            self.assertNotIn("internal field", response.json()["detail"])
            status = client.get("/api/status").json()
            self.assertEqual(status["count"], 0)
            self.assertIsNone(status["last_import"])

    def test_import_labels_goal_and_backup(self):
        payload = ("Tipo de actividad;Fecha;Título;Distancia;Tiempo;Ascenso total;ID de actividad\n"
                   "Carrera;2025-08-31 10:30:00;Rodaje;5,01;00:24:38;122;11\n"
                   "Ciclismo;2025-08-31 10:30:00;Bici;5,01;00:24:38;122;12\n")
        with TestClient(app) as client:
            for expected in [1, 0]:
                response = client.post("/api/import", files=[("files", ("garmin.csv", payload, "text/csv"))])
                self.assertEqual((response.json()["added"], response.json()["skipped"]), (expected, 1))
            self.assertEqual(client.patch("/api/activities/1", json={
                "surface": "pista", "race": True, "barefoot": True, "competition": "Prueba"}).status_code, 200)
            with store.connection() as conn:
                store.upsert(conn, [garmin.api_run(summary())])
            run = client.get("/api/activities/1").json()
            self.assertEqual((run["surface"], run["race"], run["barefoot"]), ("pista", True, True))
            self.assertEqual(client.put("/api/goals/2025", json={"km": 600}).status_code, 200)
            self.assertEqual(client.get("/api/overview?year=2025").json()["goal"], 600)
            self.assertTrue(client.get("/api/backup").content.startswith(b"SQLite format 3"))
            self.assertIn("5,01", client.get("/api/export?year=2025").text)
            self.assertEqual(client.get("/api/status").json()["count"], 1)
            self.assertEqual(client.get("/api/activities?tag=race").json()["total"], 1)
            self.assertGreater(client.get("/api/overview?example=true").json()["year_km"], 1000)
            self.assertEqual(client.get("/api/status").json()["count"], 1)

    def test_ytd_includes_cutoff_but_not_following_day(self):
        data = [garmin.api_run(summary(1, timestamp="2024-02-29 10:00:00")),
                garmin.api_run(summary(2, timestamp="2024-03-01 10:00:00")),
                garmin.api_run(summary(3, timestamp="2023-02-28 10:00:00"))]
        result = analytics.comparison(data, "ytd", 2024, 2023, date(2024, 2, 29))
        self.assertEqual(result["compare_end"], date(2023, 2, 28))
        self.assertEqual((result["total"]["count"], result["previous"]["count"]), (1, 1))
        self.assertEqual(result["primary"][-1]["accumulated"], 5.01)
        self.assertEqual(analytics.shift_year(date(2024, 2, 29), 2023), date(2023, 2, 28))

    def test_calendar_year_compares_current_year_to_the_same_date(self):
        days = ["2026-05-01", "2025-05-01", "2025-07-01"]
        with store.connection() as conn:
            store.upsert(conn, [
                garmin.api_run(summary(i, timestamp=day + " 10:00:00"))
                for i, day in enumerate(days, start=1)
            ])
        with TestClient(app) as client, patch.object(store, "today", return_value=date(2026, 6, 1)):
            result = client.get("/api/comparison").json()
            self.assertEqual((result["end"], result["compare_end"]), ("2026-06-01", "2025-06-01"))
            self.assertEqual((result["total"]["km"], result["previous"]["km"]), (5.01, 5.01))
            self.assertTrue(result["same_date"])
            closed = client.get("/api/comparison?year=2025&versus=2024").json()
            self.assertEqual((closed["end"], closed["compare_end"]), ("2025-12-31", "2024-12-31"))
            self.assertFalse(closed["same_date"])
            self.assertEqual(client.get("/api/comparison?year=2025&versus=2025").status_code, 422)

    def test_week_53_is_aligned_to_the_nearest_monday(self):
        aligned = analytics.comparison([], "week", 2026, 2025, date(2026, 12, 30))
        self.assertEqual(aligned["compare_start"], date(2025, 12, 29))
        self.assertEqual(aligned["compare_end"], date(2026, 1, 4))
        self.assertTrue(aligned["week_aligned"])
        equivalent = analytics.comparison([], "week", 2026, 2020, date(2026, 12, 30))
        self.assertEqual(equivalent["compare_start"], date(2020, 12, 28))
        self.assertFalse(equivalent["week_aligned"])
        self.assertEqual(analytics.windows("week", 2021, 2020, date(2021, 1, 1))[2], date(2019, 12, 30))

    def test_custom_comparison_includes_weekly_rates_and_totals(self):
        days = [("2026-06-01", 10000), ("2026-05-05", 20000)]
        runs = [garmin.api_run({**summary(i, timestamp=day + " 10:00:00"), "distance": meters})
                for i, (day, meters) in enumerate(days, start=1)]
        result = analytics.comparison(runs, "custom", 2026, 2026, date(2026, 6, 10),
                                      date(2026, 6, 1), date(2026, 6, 7), date(2026, 5, 1), date(2026, 5, 14))
        self.assertEqual((result["total"]["days"], result["previous"]["days"]), (7, 14))
        self.assertEqual((result["total"]["km"], result["previous"]["km"]), (10, 20))
        self.assertEqual(result["total"]["km_per_week"], result["previous"]["km_per_week"])

    def test_race_tolerance_and_record_cache_invalidation(self):
        run = garmin.api_run({**summary(1), "distance": 5040, "fastestSplit_5000": None})
        with store.connection() as conn:
            store.upsert(conn, [run])
        with TestClient(app) as client:
            self.assertEqual(client.get("/api/records").json(), [])
            response = client.patch("/api/activities/1", json={"surface": "asfalto", "race": True, "barefoot": False})
            self.assertEqual(response.status_code, 200)
            best = client.get("/api/records").json()[0]["best"]
            self.assertEqual((best["distance"], best["method"]), (5000, "Actividad completa"))
            self.assertEqual(client.get("/api/overview").json()["records"], [best])
            self.assertEqual(client.get("/api/overview?include_records=false").json()["records"], [])

    def test_training_record_accepts_up_to_half_a_percent_extra_distance(self):
        training = {"id": 1, "name": "Rodaje de prueba", "started": "2025-08-31T10:30:00",
                    "surface": "asfalto", "seconds": 2700.4, "race": False, "bests": {}}
        for distance in (10000, 10030, 10050):
            with self.subTest(distance=distance):
                record, = analytics.records([{**training, "distance": distance}])
                self.assertEqual((record["distance"], record["seconds"], record["method"]),
                                 (10000, 2700.4, "Actividad completa"))
        for distance in (9980, 10050.01):
            with self.subTest(distance=distance):
                self.assertEqual(analytics.records([{**training, "distance": distance}]), [])
        record, = analytics.records([{**training, "distance": 10030, "bests": {"10000": 2690.2}}])
        self.assertEqual((record["seconds"], record["method"]), (2690.2, "Parcial Garmin"))

    def test_race_record_and_filter_share_inclusive_distance_bounds(self):
        race = {"id": 1, "name": "Cursa de prueba", "started": "2025-08-31T10:30:00",
                "surface": "asfalto", "seconds": 2400.2, "race": True, "bests": {}}
        with TestClient(app) as client:
            status = client.get("/api/status").json()
        bounds = next(target for target in status["competition_distances"] if target["meters"] == 10000)
        self.assertEqual((bounds["minimum"], bounds["maximum"]), (9900, 10100))
        self.assertEqual(status["competition_distance_tolerance"], 0.02)
        for distance in (9900, 9980, 10020, 10100):
            with self.subTest(distance=distance):
                record, = analytics.records([{**race, "distance": distance}])
                self.assertEqual((record["distance"], record["seconds"]), (10000, 2400.2))
        for distance in (9899.99, 10100.01):
            with self.subTest(distance=distance):
                self.assertEqual(analytics.records([{**race, "distance": distance}]), [])

    def test_garmin_retries_one_transient_network_failure(self):
        attempts = 0

        def handler(request):
            nonlocal attempts
            if request.url.path == garmin.TOKEN:
                return httpx.Response(200, text="valid-token")
            attempts += 1
            if attempts == 1:
                raise httpx.ReadTimeout("Temporary timeout", request=request)
            return httpx.Response(200, json=[])

        with patch.object(garmin, "sleep") as pause:
            garmin.verify("test-garmin-key", httpx.MockTransport(handler))
        self.assertEqual(attempts, 2)
        pause.assert_called_once_with(2)

    def test_yearly_distances_align_months_and_cutoff(self):
        data = [garmin.api_run(summary(1, timestamp="2024-02-29 10:00:00")),
                garmin.api_run(summary(2, timestamp="2024-03-01 10:00:00")),
                garmin.api_run(summary(3, "running", timestamp="2023-02-28 10:00:00"))]
        with store.connection() as conn:
            store.upsert(conn, data)
        with TestClient(app) as client:
            years = client.get("/api/yearly-distance").json()
            self.assertEqual([item["year"] for item in years], [2023, 2024])
            self.assertEqual(years[1]["months"][:3], [0, 5.01, 5.01])
            self.assertEqual(years[1]["km"], 10.02)
            comparable = client.get("/api/yearly-distance?cutoff=2024-02-29").json()
            self.assertEqual([item["months"] for item in comparable], [[0, 5.01], [0, 5.01]])
            trail = client.get("/api/yearly-distance?surface=trail&cutoff=2024-02-29").json()
            self.assertEqual([item["km"] for item in trail], [0, 5.01])

    def test_record_progression_counts_improvements_and_respects_surface(self):
        activities = [
            (1, "2023-05-01", "running", 5200, 1550, 1500),
            (2, "2024-05-01", "running", 5000, 1440, 1450),
            (3, "2024-06-01", "running", 5000, 1490, 1500),
            (4, "2025-05-01", "running", 5200, 1460, 1440),
            (5, "2025-06-01", "trail_running", 5500, 1420, 1400),
        ]
        with store.connection() as conn:
            store.upsert(conn, [
                garmin.api_run({**summary(identity, kind, day + " 10:00:00"),
                                "distance": meters, "duration": seconds, "fastestSplit_5000": segment})
                for identity, day, kind, meters, seconds, segment in activities
            ])
        with TestClient(app) as client:
            paved = client.get("/api/records?surface=asfalto").json()[0]
            self.assertEqual([mark["seconds"] for mark in paved["milestones"]], [1500, 1440])
            self.assertEqual(paved["milestones"][-1]["method"], "Actividad completa")
            self.assertEqual(paved["best"]["started"], "2025-05-01T10:00:00")
            self.assertEqual(client.get("/api/records").json()[0]["best"]["surface"], "trail")
            self.assertEqual(client.get("/api/records?surface=pista").json(), [])


if __name__ == "__main__":
    unittest.main()
