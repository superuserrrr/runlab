import io
import unittest
import zipfile
from unittest.mock import MagicMock, patch

from runlab import importers


def tcx(altitudes):
    points = "".join(f"<Trackpoint><AltitudeMeters>{altitude}</AltitudeMeters></Trackpoint>"
                     for altitude in altitudes)
    return f"""<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
      <Activities><Activity Sport="Running"><Id>2025-08-31T10:30:00Z</Id>
        <Lap StartTime="2025-08-31T10:30:00Z">
          <TotalTimeSeconds>300</TotalTimeSeconds><DistanceMeters>1000</DistanceMeters>
          <Track>{points}</Track>
        </Lap>
      </Activity></Activities>
    </TrainingCenterDatabase>""".encode()


def garmin_csv(day):
    return ("Activity Type,Date,Title,Distance,Time\n"
            f"running,2025-08-{day:02d} 10:30:00,Rodaje,5,00:25:00\n").encode()


class ImportersTest(unittest.TestCase):
    def test_tcx_ignores_submeter_noise(self):
        runs = list(importers.file_runs("rodaje.tcx", tcx([100.0, 100.4, 100.1, 100.3] * 4)))
        self.assertEqual(len(runs), 1)
        self.assertEqual(runs[0]["elevation"], 0)
        self.assertEqual(runs[0]["laps"], [{"distance": 1000, "seconds": 300}])

    def test_tcx_counts_gradual_climbs_on_both_sides_of_descent(self):
        altitudes = [100, 100.4, 100.8, 101.2, 100.8, 100.4, 100, 100.5, 101]
        run = next(importers.file_runs("colinas.tcx", tcx(altitudes)))
        self.assertAlmostEqual(run["elevation"], 2.2)

    def test_tcx_marks_missing_altitude_as_unknown(self):
        for altitudes in ([], ["", " "], ["", "NaN", -2]):
            with self.subTest(altitudes=altitudes):
                run = next(importers.file_runs("cinta.tcx", tcx(altitudes)))
                self.assertIsNone(run["elevation"])

    def test_zip_accepts_valid_members_at_the_combined_limit(self):
        first, second = garmin_csv(30), garmin_csv(31)
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("archivos/primera.csv", first)
            archive.writestr("archivos/segunda.CSV", second)
            archive.writestr("info.txt", "Actividades del fin de semana")
        with patch.object(importers, "MAX_ZIP_EXPANDED_SIZE", len(first) + len(second)):
            runs = list(importers.file_runs("actividades.zip", buffer.getvalue()))
        self.assertEqual([run["started"][:10] for run in runs], ["2025-08-30", "2025-08-31"])

    def test_zip_reduces_the_read_budget_using_bytes_returned(self):
        first, second = garmin_csv(30), garmin_csv(31)
        limit = len(first) + len(second) - 1
        first_member = zipfile.ZipInfo("primera.csv")
        first_member.file_size = len(first)
        second_member = zipfile.ZipInfo("segunda.csv")
        archive = MagicMock(spec=zipfile.ZipFile)
        archive.__enter__.return_value = archive
        archive.infolist.return_value = [first_member, second_member]
        first_file, second_file = io.BytesIO(first), io.BytesIO(second)
        archive.open.side_effect = [first_file, second_file]

        with (patch.object(importers, "MAX_ZIP_EXPANDED_SIZE", limit),
              patch.object(importers.zipfile, "ZipFile", return_value=archive),
              patch.object(first_file, "read", wraps=first_file.read) as first_read,
              patch.object(second_file, "read", wraps=second_file.read) as second_read):
            runs = importers.file_runs("actividades.zip", b"")
            self.assertEqual(next(runs)["started"][:10], "2025-08-30")
            with self.assertRaisesRegex(ValueError, "El contenido descomprimido excede el límite"):
                next(runs)

        first_read.assert_called_once_with(limit + 1)
        second_read.assert_called_once_with(limit - len(first) + 1)
