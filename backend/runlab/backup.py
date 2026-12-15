"""Genera una copia SQLite coherente con la aplicación en marcha."""
import argparse
import sys
import tempfile
from pathlib import Path

from .store import backup


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", help="Archivo de destino. Usa - para escribir en stdout.")
    args = parser.parse_args()
    if args.destination == "-":
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "runlab.sqlite3"
            backup(path)
            with path.open("rb") as file:
                while data := file.read(65536):
                    sys.stdout.buffer.write(data)
    else:
        backup(Path(args.destination))


if __name__ == "__main__":
    main()
