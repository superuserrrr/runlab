import os
import sqlite3
import tempfile
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo
import json

ZONE = ZoneInfo(os.getenv("RUNLAB_TIMEZONE", "Europe/Madrid"))
DB = Path(os.getenv("RUNLAB_DB", "data/runlab.sqlite3"))
SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
 id INTEGER PRIMARY KEY,
 garmin_id TEXT UNIQUE,
 fingerprint TEXT NOT NULL,
 started TEXT NOT NULL,
 started_utc TEXT,
 name TEXT NOT NULL,
 surface TEXT NOT NULL CHECK(surface IN ('asfalto','trail','cinta','pista')),
 distance REAL NOT NULL,
 seconds REAL NOT NULL,
 elevation REAL,
 vo2_max REAL CHECK(vo2_max > 0),
 laps TEXT NOT NULL DEFAULT '[]',
 bests TEXT NOT NULL DEFAULT '{}',
 race INTEGER NOT NULL DEFAULT 0,
 barefoot INTEGER NOT NULL DEFAULT 0,
 competition TEXT NOT NULL DEFAULT '',
 classified INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS run_day ON runs(started);
CREATE INDEX IF NOT EXISTS run_fingerprint ON runs(fingerprint);
CREATE INDEX IF NOT EXISTS run_start_utc ON runs(started_utc);
CREATE TABLE IF NOT EXISTS goals (year INTEGER PRIMARY KEY, km REAL NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


def today():
    return datetime.now(ZONE).date()


@contextmanager
def connection(path=None):
    database = path if path is not None else DB
    database.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(database, timeout=15)
    conn.row_factory = sqlite3.Row
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def initialize():
    with connection() as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.executescript(SCHEMA)
        conn.execute("BEGIN IMMEDIATE")
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(runs)")}
        if "vo2_max" not in columns:
            conn.execute("ALTER TABLE runs ADD COLUMN vo2_max REAL CHECK(vo2_max > 0)")
        conn.execute("CREATE INDEX IF NOT EXISTS run_vo2_day ON runs(started) WHERE vo2_max IS NOT NULL")


def as_run(row):
    run = dict(row)
    for field in ("laps", "bests"):
        run[field] = json.loads(run[field])
    for field in ("race", "barefoot"):
        run[field] = bool(run[field])
    for field in ("fingerprint", "classified", "started_utc", "garmin_id"):
        run.pop(field, None)
    return run


def runs(conn):
    return [as_run(row) for row in conn.execute("SELECT * FROM runs ORDER BY started DESC, id DESC")]


def setting(conn, key):
    row = conn.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return row["value"] if row else None


def set_setting(conn, key, value):
    conn.execute("INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                 (key, value))

def bump_records_revision(conn):
    conn.execute(
        """INSERT INTO settings (key, value) VALUES ('records_revision', '1')
           ON CONFLICT(key) DO UPDATE SET value=CAST(settings.value AS INTEGER)+1"""
    )


def record_runs(conn, surface):
    for row in conn.execute(
        """SELECT id, started, name, surface, distance, seconds, bests, race
           FROM runs WHERE (? IS NULL OR surface=?)""", (surface, surface),
    ):
        run = dict(row)
        run["bests"] = json.loads(run["bests"])
        yield run


def upsert(conn, batch):
    added = updated = unchanged = 0
    conn.execute("BEGIN IMMEDIATE")
    for run in batch:
        garmin_id = run.get("garmin_id")
        fingerprint = f'{run["started"]}:{round(run["distance"] / 10)}'
        current = conn.execute("SELECT * FROM runs WHERE garmin_id=?", (garmin_id,)).fetchone() if garmin_id else None
        if not current:
            current = conn.execute(
                """SELECT * FROM runs WHERE (fingerprint=? OR (started_utc=? AND ABS(distance-?)<20))
                   AND (? IS NULL OR garmin_id IS NULL) ORDER BY id LIMIT 1""",
                (fingerprint, run.get("started_utc"), run["distance"], garmin_id),
            ).fetchone()
        values = {
            "garmin_id": garmin_id,
            "fingerprint": fingerprint,
            "started": run["started"],
            "started_utc": run.get("started_utc"),
            "name": run["name"],
            "surface": run["surface"],
            "distance": run["distance"],
            "seconds": run["seconds"],
            "elevation": run.get("elevation"),
            "vo2_max": run.get("vo2_max"),
            "laps": json.dumps(run.get("laps", [])),
            "bests": json.dumps(run.get("bests", {}), sort_keys=True),
            "race": int(run.get("race", False)),
        }
        if current:
            for field in ("garmin_id", "started_utc", "elevation", "vo2_max"):
                if values[field] is None:
                    values[field] = current[field]
            if current["garmin_id"] and not garmin_id:
                for field in ("fingerprint", "started", "name", "surface", "distance", "seconds", "elevation"):
                    values[field] = current[field]
            if values["laps"] == "[]" or (run.get("summary_laps") and current["laps"] != "[]"):
                values["laps"] = current["laps"]
            values["bests"] = json.dumps({**json.loads(current["bests"]), **run.get("bests", {})}, sort_keys=True)
            if current["classified"]:
                values["surface"], values["race"] = current["surface"], current["race"]
            if all(current[key] == value for key, value in values.items()):
                unchanged += 1
                continue
            conn.execute(
                f"UPDATE runs SET {', '.join(f'{key}=?' for key in values)} WHERE id=?",
                (*values.values(), current["id"]),
            )
            updated += 1
        else:
            conn.execute(
                f"INSERT INTO runs ({', '.join(values)}) VALUES ({', '.join('?' for _ in values)})",
                tuple(values.values()),
            )
            added += 1
    if added or updated:
        bump_records_revision(conn)
    return {"added": added, "updated": updated, "unchanged": unchanged}


def backup(target: Path):
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as file:
        temporary = Path(file.name)
    try:
        with connection() as source:
            dest = sqlite3.connect(temporary)
            try:
                source.backup(dest)
                if dest.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                    raise RuntimeError("La copia no ha superado la comprobación de integridad.")
            finally:
                dest.close()
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)
