import os
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from runlab import analytics, auth, garmin, store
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
        week = analytics.windows("week", 2021, 2020, date(2021, 1, 1))
        self.assertEqual(week[2], date(2019, 12, 23))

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
