import json
import os
import tempfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from threading import Lock
from time import monotonic, sleep
import zipfile

import httpx

from . import store
from .importers import MAX_SIZE, RECORDS, RUN_TYPES, file_runs, normalize, number, slug

HOST = "https://personal.connectapi.garmin.com"
TOKEN = "/personalapitoken-service/personal-api/personal-api-key/token"
SEARCH = "/activitylist-service/activities/search/activities"
LOCK = Lock()
TOKEN_LOCK = Lock()
cached_token: tuple[str, str, float] | None = None


class GarminError(Exception):
    pass


def managed_key():
    return bool(os.getenv("GARMIN_PERSONAL_API_KEY_FILE") or os.getenv("GARMIN_PERSONAL_API_KEY", "").strip())


def key_file():
    return store.DB.with_name("garmin-personal.key")


def key():
    path = os.getenv("GARMIN_PERSONAL_API_KEY_FILE")
    env_key = os.getenv("GARMIN_PERSONAL_API_KEY", "").strip()
    if env_key and not path:
        return env_key
    try:
        return (Path(path) if path else key_file()).read_text().strip()
    except OSError:
        return ""


def verify(api_key=None, transport=None):
    api_key = key() if api_key is None else api_key
    if not api_key:
        raise GarminError("Configura la clave de la API personal de Garmin.")
    try:
        with httpx.Client(base_url=HOST, timeout=15, transport=transport) as client:
            response = get(client, api_key, SEARCH, params={"activityType": "running", "limit": 1})
            activities = response.json()
            if not isinstance(activities, list) or not all(isinstance(item, dict) for item in activities):
                raise GarminError("Garmin ha devuelto una respuesta de actividades inesperada.")
    except httpx.RequestError as exc:
        raise GarminError("No se ha podido contactar con Garmin.") from exc
    except ValueError as exc:
        raise GarminError("Garmin ha devuelto una respuesta que RunLab no ha podido interpretar.") from exc


def connect(api_key, transport=None):
    if managed_key():
        raise GarminError("La clave se administra desde la configuración del servidor.")
    if not LOCK.acquire(blocking=False):
        raise GarminError("Espera a que termine la sincronización en curso.")
    try:
        verify(api_key, transport)
        path = key_file()
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as file:
            temporary = Path(file.name)
            file.write(api_key)
        try:
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)
    except OSError as exc:
        raise GarminError("No se ha podido guardar la clave verificada.") from exc
    finally:
        LOCK.release()


def check(response):
    match response.status_code:
        case 401 | 403:
            raise GarminError("Garmin ha rechazado el acceso. Comprueba que tu clave personal siga activa.")
        case 429:
            raise GarminError("Garmin ha limitado temporalmente las solicitudes. Vuelve a intentarlo más tarde.")
    if not response.is_success:
        raise GarminError(f"Garmin ha respondido con un error ({response.status_code}).")
    return response


def request_with_retry(method, path, **kwargs):
    try:
        return method(path, **kwargs)
    except httpx.RequestError:
        sleep(2)
        return method(path, **kwargs)


def bearer(client, api_key, refresh=False):
    global cached_token
    with TOKEN_LOCK:
        if cached_token and cached_token[0] == api_key and cached_token[2] > monotonic() and not refresh:
            return cached_token[1]
        response = check(request_with_retry(client.post, TOKEN, headers={"Accept": "*/*", "Authorization": f"ApiKey {api_key}"}))
        token = response.text.strip()
        if not token or any(char.isspace() for char in token):
            raise GarminError("Garmin ha devuelto un token en un formato inesperado.")
        cached_token = (api_key, token, monotonic() + 1800)
        return token


def get(client, api_key, path, **kwargs):
    response = request_with_retry(client.get, path, headers={"Authorization": f"Bearer {bearer(client, api_key)}"}, **kwargs)
    if response.status_code == 401:
        response = request_with_retry(client.get, path, headers={"Authorization": f"Bearer {bearer(client, api_key, True)}"}, **kwargs)
    return check(response)


def api_run(row):
    kind = slug((row.get("activityType") or {}).get("typeKey"))
    surface = RUN_TYPES.get(kind)
    if not surface and (kind.startswith("running_") or kind.endswith("_running")):
        surface = "asfalto"
    bests = {str(meters): value for meters in RECORDS if (value := number(row.get(f"fastestSplit_{meters}")))}
    run = normalize(
        started=row.get("startTimeLocal") or row.get("startTimeGMT"),
        utc=row.get("startTimeGMT"), name=row.get("activityName"), surface=surface,
        distance=row.get("distance"), duration=row.get("duration"), elevation=row.get("elevationGain"),
        garmin_id=row.get("activityId"), race=(row.get("eventType") or {}).get("typeKey") == "race", bests=bests,
    )
    estimate = row.get("vO2MaxValue")
    if run and not isinstance(estimate, bool) and (value := number(estimate)):
        run["vo2_max"] = value
    return run


def sync(full=False, transport=None):
    if not LOCK.acquire(blocking=False):
        raise GarminError("Ya hay una sincronización en curso.")
    try:
        api_key = key()
        if not api_key:
            raise GarminError("Configura la clave de la API personal de Garmin para sincronizar.")
        with store.connection() as conn:
            checkpoint = store.setting(conn, "sync_day")
        params = {"activityType": "running", "limit": 99, "sortOrder": "desc", "sortBy": "startLocal",
                  "endDate": store.today().isoformat()}
        if checkpoint and not full:
            params["startDate"] = (date.fromisoformat(checkpoint) - timedelta(days=14)).isoformat()
        totals = {"added": 0, "updated": 0, "unchanged": 0, "skipped": 0}
        seen_ids = set()
        offset = 0
        with httpx.Client(base_url=HOST, timeout=30, transport=transport) as client:
            while True:
                page = get(client, api_key, SEARCH, params={**params, "start": offset}).json()
                if not isinstance(page, list) or not all(isinstance(item, dict) for item in page):
                    raise GarminError("Garmin ha devuelto una lista de actividades inesperada.")
                if not page:
                    break
                batch = []
                for item in page:
                    garmin_id = item.get("activityId")
                    if garmin_id and garmin_id not in seen_ids:
                        seen_ids.add(garmin_id)
                        if run := api_run(item):
                            batch.append(run)
                            continue
                    totals["skipped"] += 1
                if all(item.get("activityId") for item in page) and not batch and len(page) == 99:
                    raise GarminError("Garmin repitió una página o devolvió actividades sin datos suficientes.")
                with store.connection() as conn:
                    for field, amount in store.upsert(conn, batch).items():
                        totals[field] += amount
                offset += len(page)
                if len(page) < 99:
                    break
        synced = datetime.now(timezone.utc).isoformat(timespec="seconds")
        with store.connection() as conn:
            store.set_setting(conn, "sync_day", params["endDate"])
            store.set_setting(conn, "last_sync", synced)
            store.set_setting(conn, "garmin_verified", synced)
        return {**totals, "last_sync": synced}
    except httpx.RequestError as exc:
        raise GarminError("No se ha podido contactar con Garmin. Puedes volver a sincronizar.") from exc
    except (ValueError, TypeError, AttributeError) as exc:
        raise GarminError("Garmin ha devuelto datos que RunLab no ha podido interpretar.") from exc
    finally:
        LOCK.release()


def load_laps(run_id):
    api_key = key()
    if not api_key:
        raise GarminError("Configura la clave personal de Garmin para descargar los parciales.")
    with store.connection() as conn:
        row = conn.execute("SELECT id, garmin_id, started_utc, distance FROM runs WHERE id=?", (run_id,)).fetchone()
    if not row or not row["garmin_id"] or not row["garmin_id"].isdigit():
        raise GarminError("Puedes obtener los parciales importando el archivo FIT o TCX de la actividad.")
    try:
        with httpx.Client(base_url=HOST, timeout=30) as client:
            path = f'/download-service/files/activity/{row["garmin_id"]}'
            headers = {"Authorization": f"Bearer {bearer(client, api_key)}"}
            with client.stream("GET", path, headers=headers) as response:
                check(response)
                payload = bytearray()
                for chunk in response.iter_bytes():
                    payload.extend(chunk)
                    if len(payload) > MAX_SIZE:
                        raise GarminError("El archivo de Garmin excede el límite de importación.")
        candidates = [run for run in file_runs("activity.zip", bytes(payload)) if run and run["laps"]]
        for run in candidates:
            if row["started_utc"] and row["started_utc"] == run["started_utc"]:
                break
        else:
            if len(candidates) != 1 or abs(candidates[0]["distance"] - row["distance"]) > 100:
                raise GarminError("Garmin no ha devuelto parciales para esta actividad.")
            run = candidates[0]
        with store.connection() as conn:
            conn.execute("UPDATE runs SET laps=? WHERE id=?", (json.dumps(run["laps"]), run_id))
            return store.as_run(conn.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())
    except (ValueError, zipfile.BadZipFile, httpx.RequestError) as exc:
        raise GarminError("No se han podido leer los parciales de Garmin.") from exc
