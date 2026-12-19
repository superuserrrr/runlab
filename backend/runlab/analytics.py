from bisect import bisect_right
from calendar import monthrange
from datetime import date, timedelta

from .importers import RECORDS

MONTHS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"]
DAY = timedelta(days=1)
RACE_RECORD_TOLERANCE = 0.01
TRAINING_OVERSHOOT_TOLERANCE = 0.005
COMPETITION_COMPARISON_TOLERANCE = 0.02
COMPETITION_DISTANCES = tuple(
    {"meters": meters, "label": label,
     "minimum": meters - meters * RACE_RECORD_TOLERANCE,
     "maximum": meters + meters * RACE_RECORD_TOLERANCE}
    for meters, label in RECORDS.items()
)


def shift_year(day, year):
    return day.replace(year=year, day=min(day.day, monthrange(year, day.month)[1]))


def month_after(day):
    return date(day.year + (day.month == 12), day.month % 12 + 1, 1)


def windows(mode, year, versus, anchor, start=None, end=None, compare_start=None, compare_end=None):
    if year == versus and (mode != "custom" or not compare_start or not compare_end):
        raise ValueError("Elige dos años distintos para comparar.")
    if mode == "custom":
        if not start or not end:
            raise ValueError("Indica las dos fechas del periodo.")
        if bool(compare_start) != bool(compare_end):
            raise ValueError("Indica ambas fechas del periodo de comparación.")
        a, b = start, end
        c, d = (compare_start, compare_end) if compare_start else (
            shift_year(start, start.year + versus - year), shift_year(end, end.year + versus - year))
    else:
        point = shift_year(anchor, year)
        if mode in {"year", "ytd"}:
            a = date(year, 1, 1)
            b = point if mode == "ytd" or year == anchor.year else date(year, 12, 31)
        elif mode == "quarter":
            a = date(year, (point.month - 1) // 3 * 3 + 1, 1)
            b = month_after(month_after(month_after(a))) - DAY
        elif mode == "month":
            a = point.replace(day=1)
            b = month_after(a) - DAY
        else:
            a = point - DAY * point.weekday()
            b = a + DAY * 6
        if mode == "week":
            # Use the same ISO week with Monday–Sunday alignment.
            iso_year, week, _ = point.isocalendar()
            comparison_iso_year = versus + iso_year - year
            try:
                c = date.fromisocalendar(comparison_iso_year, week, 1)
            except ValueError:
                # Align to the Monday nearest the equivalent calendar date.
                equivalent = shift_year(a, a.year + versus - year)
                c = equivalent + ((3 - equivalent.weekday()) % 7 - 3) * DAY
            d = c + DAY * 6
        else:
            c, d = shift_year(a, versus), shift_year(b, versus)
            if mode == "month":
                d = month_after(c) - DAY
    if a > b or c > d or (b - a).days > 3653 or (d - c).days > 3653:
        raise ValueError("Selecciona periodos válidos de hasta diez años.")
    if (a, b) == (c, d):
        raise ValueError("Elige dos periodos distintos para comparar.")
    return a, b, c, d


def summary(runs, days=None):
    meters = sum(run["distance"] for run in runs)
    seconds = sum(run["seconds"] for run in runs)
    elevations = [run["elevation"] for run in runs if run["elevation"] is not None]
    elevation = sum(elevations) if elevations else None
    result = {"km": meters / 1000, "seconds": seconds, "pace": seconds * 1000 / meters if meters else None,
              "elevation": elevation, "count": len(runs)}
    if days:
        result.update(days=days, km_per_week=meters / 1000 / days * 7, count_per_week=len(runs) / days * 7,
                      elevation_per_week=elevation / days * 7 if elevation is not None else None)
    return result


def yearly_distance(runs, cutoff=None, surface=None, tag=None):
    month_count = cutoff.month if cutoff else 12
    last_day = cutoff.strftime("%m-%d") if cutoff else "12-31"
    years = {}
    for run in runs:
        started = run["started"]
        year = int(started[:4])
        months = years.setdefault(year, [0.0] * month_count)
        if started[5:10] > last_day or (surface and run["surface"] != surface) or (tag and not run[tag]):
            continue
        months[int(started[5:7]) - 1] += run["distance"]
    return [{"year": year, "km": sum(months) / 1000, "months": [meters / 1000 for meters in months]}
            for year, months in sorted(years.items())]


def buckets(start, end, monthly, step):
    points = []
    cursor = start
    while cursor <= end:
        following = month_after(cursor) if monthly else cursor + DAY * step
        label = MONTHS[cursor.month - 1] if monthly else f"{cursor.day} {MONTHS[cursor.month - 1].lower()}"
        if monthly and (end.year != start.year):
            label += f" {cursor.year}"
        points.append((cursor.isoformat(), (min(end + DAY, following) - DAY).isoformat(), label))
        cursor = following
    return points


def series(runs, points):
    starts = [point[0] for point in points]
    by_bucket = [[] for _ in points]
    for run in runs:
        day = run["started"][:10]
        index = bisect_right(starts, day) - 1
        if index >= 0 and day <= points[index][1]:
            by_bucket[index].append(run)
    cumulative = 0
    data = []
    for (start, end, label), bucket in zip(points, by_bucket, strict=True):
        totals = summary(bucket)
        cumulative += totals["km"]
        data.append({"start": start, "end": end, "label": label, **totals, "accumulated": cumulative})
    return data


def comparison(runs, mode, year, versus, anchor, start=None, end=None, compare_start=None, compare_end=None,
               surface=None, tag=None):
    a, b, c, d = windows(mode, year, versus, anchor, start, end, compare_start, compare_end)
    eligible = [run for run in runs if (not surface or run["surface"] == surface)
                and (not tag or run[tag])]
    left = [run for run in eligible if a.isoformat() <= run["started"][:10] <= b.isoformat()]
    right = [run for run in eligible if c.isoformat() <= run["started"][:10] <= d.isoformat()]
    span = max((b - a).days, (d - c).days) + 1
    monthly = mode in {"year", "ytd", "quarter"} or span > 120
    step = 7 if span > 35 else 1
    primary = series(left, buckets(a, b, monthly, step))
    secondary = series(right, buckets(c, d, monthly, step))
    week_aligned = mode == "week" and a.isocalendar().week == 53 and c.isocalendar().week != 53
    same_date = mode == "ytd" or (mode == "year" and b != date(year, 12, 31))
    return {"primary": primary, "secondary": secondary, "total": summary(left, (b - a).days + 1),
            "previous": summary(right, (d - c).days + 1),
            "start": a, "end": b, "compare_start": c, "compare_end": d,
            "same_date": same_date, "week_aligned": week_aligned}


def record_progressions(runs):
    chronological = sorted(runs, key=lambda run: (run["started"], run["id"]))
    output = []
    for target in COMPETITION_DISTANCES:
        meters = target["meters"]
        minimum, maximum = target["minimum"], target["maximum"]
        training_maximum = meters + meters * TRAINING_OVERSHOOT_TOLERANCE
        best = None
        milestones = []
        for run in chronological:
            segment = run["bests"].get(str(meters))
            distance = run["distance"]
            full = minimum <= distance <= maximum if run["race"] else meters <= distance <= training_maximum
            if segment and (not full or segment <= run["seconds"]):
                seconds, method = segment, "Parcial Garmin"
            elif full:
                seconds, method = run["seconds"], "Actividad completa"
            else:
                continue
            if best and seconds > best["seconds"]:
                continue
            entry = {"distance": meters, "label": target["label"], "seconds": seconds, "method": method,
                     "id": run["id"], "name": run["name"], "started": run["started"], "surface": run["surface"]}
            if best is None or seconds < best["seconds"]:
                milestones.append(entry)
            best = entry
        if best:
            output.append({"best": best, "milestones": milestones})
    return output


def records(runs):
    return [progression["best"] for progression in record_progressions(runs)]
