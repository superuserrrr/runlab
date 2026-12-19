import asyncio
import csv
import io
import logging
import os
import sqlite3
import tempfile
import zipfile
from contextlib import asynccontextmanager, suppress
from datetime import date, datetime, timezone
from functools import lru_cache
from pathlib import Path
from threading import Lock
from typing import Annotated, Literal
from urllib.parse import urlsplit
from xml.etree.ElementTree import ParseError

import fitdecode
from defusedxml.common import DefusedXmlException
from fastapi import BackgroundTasks, FastAPI, File, HTTPException, Query, Request, UploadFile

from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, SecretStr
from starlette.background import BackgroundTask

from . import analytics, auth, demo, garmin, store
from .importers import MAX_SIZE, file_runs

Surface = Literal["asfalto", "trail", "cinta", "pista"]
Period = Literal["year", "ytd", "quarter", "month", "week", "custom"]
Tag = Literal["race", "barefoot"]
LOG = logging.getLogger("runlab")
PREVIEW_DEMO = os.getenv("RUNLAB_PREVIEW_DEMO") == "1"
HTML_CONTENT_SECURITY_POLICY = (
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
    "object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"
)


async def scheduled_sync(minutes):
    while True:
        await asyncio.sleep(minutes * 60)
        try:
            if garmin.key():
                await asyncio.to_thread(garmin.sync)
        except garmin.GarminError as exc:
            LOG.info("Sincronización programada: %s", exc)
        except Exception:
            LOG.exception("Error inesperado en la sincronización programada")


@asynccontextmanager
async def lifespan(app):
    bind = os.getenv("RUNLAB_BIND", "127.0.0.1")
    if bind not in {"127.0.0.1", "::1", "localhost"} and not auth.access.enabled:
        raise RuntimeError("Configura RUNLAB_PASSWORD para publicar RunLab en la red local.")
    store.initialize()
    interval = int(os.getenv("RUNLAB_SYNC_MINUTES", "0"))
    task = asyncio.create_task(scheduled_sync(interval)) if interval > 0 else None
    try:
        yield
    finally:
        if task:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


app = FastAPI(title="RunLab", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
app.include_router(auth.router)


@app.middleware("http")
async def access(request: Request, call_next):
    if request.url.path == "/api/ping":
        return await call_next(request)
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        origin = request.headers.get("origin")
        # Browser clients share the same origin through the frontend or its reverse proxy.
        host = request.headers.get("host", "")
        forwarded = request.headers.get("x-forwarded-host", "").split(",")[0].strip()
        if request.headers.get("sec-fetch-site") == "cross-site" or (
            origin is not None and urlsplit(origin).netloc not in {host, forwarded}):
            return JSONResponse({"detail": "La solicitud debe proceder de RunLab."}, status_code=403)
    path = request.url.path
    if (auth.access.enabled and path.startswith("/api/") and path not in {"/api/auth", "/api/auth/login", "/api/auth/logout"}
            and not auth.has_session(request)):
        authorization = request.headers.get("authorization")
        try:
            if not authorization or not auth.access.verify(authorization, auth.peer(request), basic=True):
                return JSONResponse({"detail": "Entra en RunLab con tu contraseña."}, status_code=401,
                                    headers={"Cache-Control": "no-store"})
        except HTTPException as exc:
            return JSONResponse({"detail": exc.detail}, status_code=exc.status_code,
                                headers={"Cache-Control": "no-store", **(exc.headers or {})})
    response = await call_next(request)
    if request.url.path.startswith("/api"):
        response.headers["Cache-Control"] = "no-store"
    if response.headers.get("Content-Type", "").startswith("text/html"):
        response.headers["Content-Security-Policy"] = HTML_CONTENT_SECURITY_POLICY
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
    return response


@app.get("/api/ping")
def ping():
    return {"ok": True}


def source(example):
    if example:
        return demo.runs()
    with store.connection() as conn:
        return store.runs(conn)


@app.get("/api/status")
def status():
    with store.connection() as conn:
        count = conn.execute("SELECT COUNT(*) FROM runs").fetchone()[0]
        last_sync = store.setting(conn, "last_sync")
        last_import = store.setting(conn, "last_import")
        garmin_verified = store.setting(conn, "garmin_verified")
    return {"today": store.today(), "count": count, "last_sync": last_sync, "last_import": last_import,
            "garmin": bool(garmin.key()), "garmin_managed": garmin.managed_key(), "garmin_verified": garmin_verified,
            "preview_demo": PREVIEW_DEMO, "competition_distance_tolerance": analytics.COMPETITION_COMPARISON_TOLERANCE,
            "competition_distances": analytics.COMPETITION_DISTANCES}


class ComparisonQuery(BaseModel):
    model_config = {"extra": "forbid"}

    mode: Period = "year"
    year: int | None = Field(default=None, ge=1902, le=9997)
    versus: int | None = Field(default=None, ge=1902, le=9997)
    anchor: date | None = None
    start: date | None = None
    end: date | None = None
    compare_start: date | None = None
    compare_end: date | None = None
    surface: Surface | None = None
    tag: Tag | None = None
    example: bool = False


def compare_data(query, data):
    anchor = query.anchor or (date(demo.YEAR, 12, 31) if query.example else store.today())
    year = query.year or anchor.year
    try:
        return analytics.comparison(data, query.mode, year, query.versus or year - 1, anchor,
                                    query.start, query.end, query.compare_start, query.compare_end,
                                    query.surface, query.tag)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.get("/api/comparison")
def get_comparison(query: Annotated[ComparisonQuery, Query()]):
    return compare_data(query, source(query.example))


@app.get("/api/yearly-distance")
def yearly_distance(example: bool = False, cutoff: date | None = None,
                    surface: Surface | None = None, tag: Tag | None = None):
    if example:
        return analytics.yearly_distance(demo.runs(), cutoff, surface, tag)
    with store.connection() as conn:
        return analytics.yearly_distance(
            conn.execute("SELECT started, distance, surface, race, barefoot FROM runs"),
            cutoff, surface, tag,
        )


@app.get("/api/records")
def record_progressions(example: bool = False, surface: Surface | None = None):
    if example:
        return demo_record_progressions(surface)
    with store.connection() as conn:
        return activity_records(conn, surface)


@lru_cache(maxsize=5)
def demo_record_progressions(surface):
    return analytics.record_progressions(run for run in demo.runs() if not surface or run["surface"] == surface)


@lru_cache(maxsize=16)
def cached_activity_records(database, identity, revision, surface):
    # File identity and revision make database replacements and writes cache misses.
    with store.connection(database) as conn:
        return analytics.record_progressions(store.record_runs(conn, surface))


def activity_records(conn, surface=None):
    info = store.DB.stat()
    revision = store.setting(conn, "records_revision")
    return cached_activity_records(store.DB, (info.st_dev, info.st_ino), revision, surface)


@app.get("/api/vo2-max")
def vo2_history(example: bool = False):
    fields = ("id", "started", "name", "surface", "vo2_max")
    if example:
        estimates = sorted((run for run in demo.runs() if run.get("vo2_max")), key=lambda run: (run["started"], run["id"]))
        return [{field: run[field] for field in fields} for run in estimates]
    with store.connection() as conn:
        return [dict(row) for row in conn.execute(
            "SELECT id, started, name, surface, vo2_max FROM runs WHERE vo2_max IS NOT NULL ORDER BY started, id"
        )]


@app.get("/api/overview")
def overview(year: Annotated[int | None, Query(ge=1902, le=9997)] = None, example: bool = False,
             include_records: bool = True):
    year = year or (demo.YEAR if example else store.today().year)
    if example:
        data = demo.runs()
        yearly = [run for run in data if run["started"].startswith(str(year))]
        years = {int(run["started"][:4]) for run in data}
        goal = 1500 if year == demo.YEAR else 1300
        recent = yearly[:5]
        progressions = demo_record_progressions(None) if include_records else []
    else:
        bounds = (date(year, 1, 1).isoformat(), date(year + 1, 1, 1).isoformat())
        with store.connection() as conn:
            years = {int(row[0]) for row in conn.execute("SELECT DISTINCT substr(started, 1, 4) FROM runs")}
            yearly = list(conn.execute(
                "SELECT distance, seconds, elevation, surface FROM runs WHERE started>=? AND started<?", bounds
            ))
            recent = [store.as_run(row) for row in conn.execute(
                "SELECT * FROM runs WHERE started>=? AND started<? ORDER BY started DESC, id DESC LIMIT 5", bounds
            )]
            row = conn.execute("SELECT km FROM goals WHERE year=?", (year,)).fetchone()
            goal = row["km"] if row else None
            progressions = activity_records(conn) if include_records else []
    return {
        "years": sorted(years | {year}, reverse=True),
        "year": year,
        "year_km": analytics.summary(yearly)["km"],
        "goal": goal,
        "surfaces": {surface: analytics.summary([run for run in yearly if run["surface"] == surface])
                     for surface in ("asfalto", "trail", "cinta", "pista")},
        "recent": recent,
        "records": [progression["best"] for progression in progressions],
    }


@app.get("/api/activities")
def activities(example: bool = False, surface: Surface | None = None, tag: Tag | None = None,
               q: Annotated[str, Query(max_length=100)] = "", month: Annotated[str | None, Query(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")] = None,
               start: date | None = None, end: date | None = None,
               offset: Annotated[int, Query(ge=0)] = 0, limit: Annotated[int, Query(ge=1, le=500)] = 50,
               race: bool | None = None):
    runs = [run for run in source(example) if (not surface or surface == run["surface"])
            and (not tag or run[tag]) and (race is None or run["race"] == race)
            and (not month or run["started"].startswith(month))
            and (not start or run["started"][:10] >= start.isoformat())
            and (not end or run["started"][:10] <= end.isoformat())
            and (not q or q.casefold() in f'{run["name"]} {run["competition"]}'.casefold())]
    return {"total": len(runs), "runs": runs[offset:offset + limit]}


@app.get("/api/activities/{run_id}")
def activity(run_id: int, example: bool = False):
    run = next((item for item in source(example) if item["id"] == run_id), None)
    if not run:
        raise HTTPException(404, "Actividad no encontrada.")
    return run


class Classification(BaseModel):
    surface: Surface
    race: bool
    barefoot: bool
    competition: str = Field(default="", max_length=120)


@app.patch("/api/activities/{run_id}")
def classify(run_id: int, patch: Classification):
    with store.connection() as conn:
        row = conn.execute(
            """UPDATE runs SET surface=?, race=?, barefoot=?, competition=?, classified=1
               WHERE id=? RETURNING *""",
            (patch.surface, patch.race, patch.barefoot, patch.competition.strip(), run_id),
        ).fetchone()
        if row:
            store.bump_records_revision(conn)
    if not row:
        raise HTTPException(404, "Actividad no encontrada.")
    return store.as_run(row)


@app.post("/api/activities/{run_id}/laps")
def load_laps(run_id: int):
    try:
        return garmin.load_laps(run_id)
    except garmin.GarminError as exc:
        raise HTTPException(502, str(exc)) from exc


class Goal(BaseModel):
    km: float = Field(gt=0, le=100000)


@app.put("/api/goals/{year}")
def edit_goal(year: int, goal: Goal):
    if not 1902 <= year <= 9997:
        raise HTTPException(422, "Año fuera de rango.")
    with store.connection() as conn:
        conn.execute("INSERT INTO goals VALUES (?,?) ON CONFLICT(year) DO UPDATE SET km=excluded.km", (year, goal.km))
    return {"year": year, "km": goal.km}


@app.post("/api/import")
async def import_activity(files: Annotated[list[UploadFile], File()]):
    if len(files) > 40:
        raise HTTPException(413, "Importa un máximo de 40 archivos a la vez.")
    payload = []
    size = 0
    for uploaded in files:
        body = await uploaded.read(MAX_SIZE - size + 1)
        size += len(body)
        if size > MAX_SIZE:
            raise HTTPException(413, "La importación supera el límite de 64 MB.")
        payload.append((uploaded.filename or "", body))
        await uploaded.close()
    return await asyncio.to_thread(import_batch, payload)


def import_batch(payload):
    batch = []
    skipped = 0
    try:
        for name, body in payload:
            for run in file_runs(name, body):
                if run:
                    batch.append(run)
                else:
                    skipped += 1
    except (ValueError, zipfile.BadZipFile, ParseError, DefusedXmlException, fitdecode.FitError, UnicodeError) as exc:
        message = str(exc) if isinstance(exc, ValueError) else "Revisa que los archivos sean exportaciones válidas."
        raise HTTPException(422, message[:250]) from exc
    except Exception as exc:
        LOG.exception("Error al leer los archivos de importación")
        raise HTTPException(422, "No se han podido leer los archivos. Revisa que sean exportaciones válidas.") from exc
    with store.connection() as conn:
        result = store.upsert(conn, batch)
        store.set_setting(conn, "last_import", store.today().isoformat())
    return {**result, "skipped": skipped}


class GarminKey(BaseModel):
    # A secret typed by the owner must not be echoed in validation errors.
    key: SecretStr


def verified_connection():
    verified = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with store.connection() as conn:
        store.set_setting(conn, "garmin_verified", verified)
    return {"garmin": True, "verified": verified}


@app.post("/api/garmin/connect")
def connect_garmin(credentials: GarminKey):
    api_key = credentials.key.get_secret_value().strip()
    if not api_key or len(api_key) > 4096 or not api_key.isascii() or not api_key.isprintable() or " " in api_key:
        raise HTTPException(422, "Introduce la clave personal que generaste en Garmin Connect.")
    try:
        garmin.connect(api_key)
    except garmin.GarminError as exc:
        raise HTTPException(502, str(exc)) from exc
    return verified_connection()


@app.post("/api/garmin/check")
def check_garmin():
    if not garmin.key():
        raise HTTPException(422, "Conecta Garmin para comprobar el acceso.")
    try:
        garmin.verify()
    except garmin.GarminError as exc:
        raise HTTPException(502, str(exc)) from exc
    return verified_connection()


JOB_LOCK = Lock()
sync_job = {"state": "idle"}


def run_sync_job(full):
    global sync_job
    try:
        job = {"state": "done", "result": garmin.sync(full)}
    except garmin.GarminError as exc:
        job = {"state": "error", "error": str(exc)}
    except (OSError, sqlite3.Error):
        LOG.exception("Error al guardar la sincronización")
        job = {"state": "error", "error": "No se han podido guardar las carreras. Revisa el almacenamiento."}
    except Exception:
        LOG.exception("Error inesperado en la sincronización")
        job = {"state": "error", "error": "Error inesperado al sincronizar. Puedes volver a intentarlo."}
    with JOB_LOCK:
        sync_job = job


@app.get("/api/sync")
def synchronize_status():
    with JOB_LOCK:
        return sync_job.copy()


@app.post("/api/sync", status_code=202)
def synchronize(tasks: BackgroundTasks, full: bool = False):
    global sync_job
    if not garmin.key():
        raise HTTPException(422, "Conecta Garmin para sincronizar.")
    with JOB_LOCK:
        if sync_job["state"] != "running":
            sync_job = {"state": "running"}
            tasks.add_task(run_sync_job, full)
        return sync_job.copy()


@app.get("/api/export")
def export(query: Annotated[ComparisonQuery, Query()]):
    result = compare_data(query, source(query.example))
    content = io.StringIO(newline="")
    writer = csv.writer(content, delimiter=";")
    writer.writerow(["Origen", "Periodo", "Inicio", "Fin", "Km", "Tiempo (s)", "Ritmo (s/km)", "Desnivel (m)", "Carreras", "Km acumulados"])
    label = "Demostración (datos ficticios)" if query.example else "RunLab"
    for side, period in (("primary", "Principal"), ("secondary", "Comparación")):
        for point in result[side]:
            values = [point[key] for key in ("km", "seconds", "pace", "elevation", "count", "accumulated")]
            writer.writerow([label, period, point["start"], point["end"],
                             *(f"{value:.2f}".replace(".", ",") if isinstance(value, float) else value for value in values)])
    return Response(content.getvalue().encode("utf-8-sig"), media_type="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="runlab-estadisticas.csv"'})


@app.get("/api/backup")
def download_backup():
    with tempfile.NamedTemporaryFile(prefix="runlab-", suffix=".sqlite3", delete=False) as file:
        path = Path(file.name)
    try:
        store.backup(path)
    except (OSError, sqlite3.Error, RuntimeError) as exc:
        path.unlink(missing_ok=True)
        raise HTTPException(500, "No se ha podido generar la copia de seguridad.") from exc
    return FileResponse(path, filename=f"runlab-{store.today()}.sqlite3", media_type="application/vnd.sqlite3",
                        background=BackgroundTask(path.unlink, missing_ok=True))


frontend = Path(os.getenv("RUNLAB_FRONTEND", "frontend/dist"))
if frontend.is_dir():
    app.mount("/", StaticFiles(directory=frontend, html=True), name="frontend")
