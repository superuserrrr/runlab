"""Datos ficticios para la vista de demostración. Nunca se persisten."""
from calendar import monthrange
from datetime import date
from functools import lru_cache

YEAR = 2025
DISTANCES = {
    2025: [62, 77, 95, 87, 107, 118, 101, 95, 115, 116, 131, 144.6],
    2024: [45, 59, 72, 76, 80, 94, 89, 85, 95, 102, 120, 137.6],
    2023: [64, 59, 83, 87, 90, 79, 74, 81, 97, 88, 98, 102],
    2022: [36, 44, 55, 62, 69, 77, 75, 58, 60, 82, 77, 91],
}
VO2_ESTIMATES = {
    2025: [45.2, 45.7, 45.4, 46.3, 47.1, 46.8, 47.7, 48.0, 47.6, 48.9, 49.2, 49.8],
    2024: [42.8, 42.6, 43.1, 43.5, 43.2, 43.8, 44.1, 43.9, 44.4, 44.7, 44.5, 45.0],
}
TERRAIN = ["asfalto", "asfalto", "asfalto", "trail", "asfalto", "cinta", "asfalto", "pista", "asfalto", "trail"]
RACES = {
    (2, 4): ("Mitja Marató del Litoral", 21097),
    (5, 6): ("10K del Parque", 10000),
    (11, 5): ("Cursa de la Tardor", 5000),
}
TITLES = {
    "asfalto": ["Rodaje al amanecer", "Rodaje suave", "Tirada larga", "Vuelta al parque", "Rodaje por el río"],
    "trail": ["Senderos de Collserola", "Trail por la sierra", "Ruta de montaña"],
    "pista": ["Series en pista", "Intervalos en pista"],
    "cinta": ["Rodaje en cinta", "Entrenamiento en cinta"],
}


@lru_cache(maxsize=1)
def runs():
    output = []
    for year, distances in DISTANCES.items():
        for month, total in enumerate(distances, 1):
            count = 10 + month % 4
            if month == 12:
                count = 13
            days = monthrange(year, month)[1]
            weights = [6 + (slot * 5 + month * 3) % 10 for slot in range(count)]
            reserved = sum(meters for (race_month, _), (_, meters) in RACES.items() if race_month == month)
            available = round(total * 1000) - reserved
            regular_weights = sum(weight for slot, weight in enumerate(weights) if (month, slot) not in RACES)
            balance = available
            for slot, weight in enumerate(weights):
                race = RACES.get((month, slot))
                if race:
                    meters = race[1]
                else:
                    meters = round(available * weight / regular_weights) if slot < count - 1 else balance
                    balance -= meters
                surface = TERRAIN[(slot + month * 2) % len(TERRAIN)]
                day = 1 + slot * (days - 2) // (count - 1)
                name = TITLES[surface][(slot + month) % len(TITLES[surface])]
                pace = 285 + (slot * 11 + month * 6) % 59 + (70 if surface == "trail" else 0)
                elevation = round(meters / 1000 * (28 if surface == "trail" else 6))
                bests = {}
                competition = ""
                if race:
                    name = competition = race[0]
                    surface = "asfalto"
                    pace = 262 + month % 4 * 3 - (year - 2024) * 5 + (25 if meters > 20000 else 0)
                    bests = {"1000": pace - 11, "5000": (pace - 4) * 5 if meters > 5000 else pace * 5}
                    if meters >= 10000:
                        bests["10000"] = pace * 10
                    elevation = round(meters / 1000 * 5)
                elif surface in {"cinta", "pista", "trail"}:
                    bests = {str(length): pace * length / 1000 for length in (1000, 5000) if meters >= length}
                duration = round(meters * pace / 1000)
                laps = [{"distance": min(1000, meters - i), "seconds": round(min(1000, meters - i) * pace / 1000)}
                        for i in range(0, meters, 1000)]
                run = {
                    "id": -(len(output) + 1), "started": f"{date(year, month, day)}T08:{slot * 3:02d}:00", "name": name,
                    "distance": meters, "seconds": duration, "elevation": elevation, "surface": surface,
                    "race": bool(competition), "barefoot": slot == 8 and month % 3 == 0,
                    "competition": competition, "laps": laps, "bests": bests,
                }
                if year in VO2_ESTIMATES and slot == 4:
                    run["vo2_max"] = VO2_ESTIMATES[year][month - 1]
                output.append(run)
    return sorted(output, key=lambda run: run["started"], reverse=True)
