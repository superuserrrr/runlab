import csv
import io
import re
import unicodedata
import zipfile
from datetime import datetime, timezone
from pathlib import PurePosixPath
from math import isfinite

import fitdecode
from defusedxml import ElementTree

from .store import ZONE

MAX_SIZE = 64 * 1024 * 1024
MAX_ZIP_EXPANDED_SIZE = 256 * 1024 * 1024
ZIP_LIMIT_MESSAGE = "El contenido descomprimido excede el límite. Divide el archivo en varios ZIP."
TCX_ELEVATION_THRESHOLD = 1.0
RECORDS = {1000: "1 km", 1609: "1 milla", 5000: "5 km", 10000: "10 km", 21098: "Media maratón", 42195: "Maratón"}
RUN_TYPES = {
    "running": "asfalto", "road_running": "asfalto", "street_running": "asfalto",
    "trail_running": "trail", "treadmill_running": "cinta", "indoor_running": "cinta",
    "track_running": "pista", "virtual_running": "cinta", "ultra_run": "trail",
    "ultra_running": "trail", "obstacle_run": "asfalto", "transition_run": "asfalto",
    "carrera": "asfalto", "correr": "asfalto", "carrera_en_carretera": "asfalto",
    "carrera_por_montana": "trail", "carrera_de_montana": "trail", "carrera_en_montana": "trail",
    "carrera_de_trail": "trail", "trail": "trail", "trail_run": "trail", "trail_carrera": "trail",
    "carrera_en_cinta": "cinta", "cinta_de_correr": "cinta", "carrera_en_pista": "pista",
    "carrera_en_interior": "cinta", "carrera_en_interiores": "cinta", "carrera_virtual": "cinta",
    "course_a_pied": "asfalto", "lauftraining": "asfalto", "indoor_track": "pista",
    "treadmill": "cinta", "track": "pista", "street": "asfalto",
}


def slug(value):
    text = unicodedata.normalize("NFKD", str(value or "").lower())
    ascii_text = "".join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", "_", ascii_text).strip("_")


def number(value):
    if isinstance(value, str):
        value = value.strip().replace("\u202f", "").replace("\u00a0", "").replace(" ", "")
        if "," in value and "." in value:
            decimal = "," if value.rfind(",") > value.rfind(".") else "."
            value = value.replace("." if decimal == "," else ",", "").replace(decimal, ".")
        else:
            value = value.replace(",", ".")
    try:
        result = float(value)
        return result if isfinite(result) and result >= 0 else None
    except (ValueError, TypeError):
        return None


def seconds(value):
    if isinstance(value, str) and ":" in value:
        parts = [number(part) for part in value.split(":")]
        if all(part is not None for part in parts) and len(parts) <= 3:
            return sum(part * 60**n for n, part in enumerate(reversed(parts)))
        return None
    return number(value)


def parse_date(value):
    if isinstance(value, datetime):
        return value
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value))
    except ValueError:
        for pattern in ("%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M", "%d/%m/%Y"):
            try:
                return datetime.strptime(str(value), pattern)
            except ValueError:
                continue
    return None


def normalize(*, started, name, surface, distance, duration, elevation=None, garmin_id=None,
              utc=None, race=False, laps=None, bests=None):
    date = parse_date(started)
    distance, duration = number(distance), seconds(duration)
    if not date or distance is None or not duration or not surface:
        return None
    utc = parse_date(utc) or (date if date.tzinfo else None)
    if utc:
        utc = utc.replace(tzinfo=timezone.utc) if utc.tzinfo is None else utc
    if date.tzinfo:
        date = date.astimezone(ZONE).replace(tzinfo=None)
    return {
        "started": date.isoformat(timespec="seconds"),
        "started_utc": utc.astimezone(timezone.utc).isoformat(timespec="seconds") if utc else None,
        "name": str(name or "Carrera")[:200],
        "surface": surface,
        "distance": distance,
        "seconds": duration,
        "elevation": number(elevation),
        "garmin_id": str(garmin_id) if garmin_id else None,
        "race": race,
        "laps": laps or [],
        "bests": bests or {},
    }


def csv_runs(data):
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("cp1252")
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
    reader = csv.DictReader(io.StringIO(text), dialect=dialect)
    headers = [slug(key) for key in (reader.fieldnames or [])]
    if not set(headers) & {"activity_type", "tipo_de_actividad", "tipo_actividad", "type", "tipo"}:
        raise ValueError("El CSV necesita la columna «Tipo de actividad» de Garmin Connect.")
    for raw_row in reader:
        row = {slug(key): value for key, value in raw_row.items()}
        def value(*keys):
            return next((row[key] for key in keys if row.get(key) not in (None, "")), None)

        surface = RUN_TYPES.get(slug(value("activity_type", "tipo_de_actividad", "tipo_actividad", "type", "tipo")))
        distance = number(value("distance", "distancia", "distance_km", "distancia_km", "distance_mi"))
        elevation = number(value("total_ascent", "ascenso_total", "altura_ganada", "ganancia_de_altura", "desnivel_positivo"))
        if "distance_mi" in headers or row.get("unit_system", "").lower() == "imperial":
            distance = distance * 1.609344 if distance is not None else None
            elevation = elevation * 0.3048 if elevation is not None else None
        yield normalize(
            started=value("date", "fecha", "start_time", "hora_de_inicio"),
            name=value("title", "titulo", "nombre", "activity_name"), surface=surface,
            distance=distance * 1000 if distance is not None else None,
            duration=value("time", "tiempo", "duration", "duracion"), elevation=elevation,
            garmin_id=value("activity_id", "id_de_actividad"),
            race=slug(value("event_type", "tipo_de_evento")) in {"race", "carrera", "competicion"},
        )


def fit_runs(data):
    activity_surface = None
    laps = []
    sessions = []
    with fitdecode.FitReader(io.BytesIO(data), check_crc=fitdecode.CrcCheck.RAISE) as fit:
        for frame in fit:
            if not isinstance(frame, fitdecode.FitDataMessage):
                continue
            def values(*keys):
                return {key: frame.get_value(key, fallback=None) for key in keys}
            if frame.name == "sport":
                sport = values("sport", "sub_sport")
                if sport["sport"] == "running":
                    activity_surface = RUN_TYPES.get(slug(sport["sub_sport"]), "asfalto")
            if frame.name == "lap":
                laps.append(values("start_time", "total_distance", "total_timer_time", "total_ascent"))
            if frame.name == "session":
                sessions.append(values("sport", "sub_sport", "start_time", "total_distance",
                                       "total_timer_time", "total_elapsed_time", "total_ascent",
                                       "first_lap_index", "num_laps"))
    for session in sessions:
        if session["sport"] != "running":
            yield None
            continue
        first = session["first_lap_index"] or 0
        count = session["num_laps"]
        session_laps = laps[first:first + count] if count is not None else (laps if len(sessions) == 1 else [])
        yield normalize(
            started=session["start_time"], name="Carrera", surface=RUN_TYPES.get(
                slug(session["sub_sport"]), activity_surface or "asfalto"),
            distance=session["total_distance"],
            duration=session["total_timer_time"] or session["total_elapsed_time"],
            elevation=session["total_ascent"],
            laps=[{"distance": lap["total_distance"], "seconds": lap["total_timer_time"], "elevation": lap["total_ascent"]}
                  for lap in session_laps if lap["total_distance"] is not None and lap["total_timer_time"]],
        )


def tcx_elevation_gain(activity):
    reference = None
    gain = None
    for point in activity.iterfind(".//{*}Trackpoint/{*}AltitudeMeters"):
        if not (point.text and point.text.strip()):
            continue
        altitude = float(point.text)
        if not isfinite(altitude):
            continue
        if reference is None:
            reference = altitude
            continue
        if gain is None:
            gain = 0.0
        change = altitude - reference
        # Keep the reference through small changes so gradual slopes can accumulate.
        if abs(change) >= TCX_ELEVATION_THRESHOLD:
            gain += max(0.0, change)
            reference = altitude
    return gain


def tcx_runs(data):
    root = ElementTree.fromstring(data)
    for activity in root.findall(".//{*}Activities/{*}Activity"):
        if activity.get("Sport") != "Running":
            yield None
            continue
        laps = []
        for lap in activity.findall("{*}Lap"):
            distance = number(lap.findtext("{*}DistanceMeters"))
            duration = number(lap.findtext("{*}TotalTimeSeconds"))
            if distance is None or duration is None:
                continue
            laps.append({"distance": distance, "seconds": duration})
        yield normalize(started=activity.findtext("{*}Id"), name="Carrera", surface="asfalto",
                        distance=sum(lap["distance"] for lap in laps), duration=sum(lap["seconds"] for lap in laps),
                        elevation=tcx_elevation_gain(activity), laps=laps)


def file_runs(name, data):
    extension = PurePosixPath(name).suffix.lower()
    readers = {".csv": csv_runs, ".fit": fit_runs, ".tcx": tcx_runs}
    if extension == ".zip":
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            members = [member for member in archive.infolist() if not member.is_dir() and
                       PurePosixPath(member.filename).suffix.lower() in readers]
            if not members:
                raise ValueError("El ZIP debe incluir archivos CSV, FIT o TCX.")
            remaining = MAX_ZIP_EXPANDED_SIZE
            if len(members) > 10000 or sum(item.file_size for item in members) > remaining:
                raise ValueError(ZIP_LIMIT_MESSAGE)
            for member in members:
                with archive.open(member) as source:
                    contents = source.read(remaining + 1)
                remaining -= len(contents)
                if remaining < 0:
                    raise ValueError(ZIP_LIMIT_MESSAGE)
                yield from file_runs(member.filename, contents)
    elif extension in readers:
        yield from readers[extension](data)
    else:
        raise ValueError("Selecciona un archivo CSV, FIT, TCX o ZIP.")
