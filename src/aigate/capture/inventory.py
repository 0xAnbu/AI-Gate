"""Inventario del dataset: única cadena de selección.

``validated manifests → selection rules → dataset_sessions.tsv → feature pipeline``

Este módulo es de solo lectura sobre los artefactos: cuenta filas de los logs
existentes y escribe únicamente el snapshot del inventario. No ejecuta Zeek, no
modifica logs y no toca manifiestos.
"""

from __future__ import annotations

import csv
from pathlib import Path

from aigate.capture.migrate import load_manifest_v2

INVENTORY_COLUMNS = (
    "session_id",
    "label",
    "provider",
    "scenario",
    "route",
    "conn",
    "dns",
    "tls",
    "http",
)

#: Columna del inventario → fichero de Zeek que la alimenta.
LOG_FILES = {
    "conn": "conn.log",
    "dns": "dns.log",
    "tls": "ssl.log",
    "http": "http.log",
}


def count_rows(path: str | Path) -> int:
    """Count data rows in a Zeek log, ignoring the ``#`` header."""
    candidate = Path(path)
    if not candidate.is_file():
        return 0
    with candidate.open(encoding="utf-8", errors="replace") as handle:
        return sum(1 for line in handle if line.strip() and not line.startswith("#"))


def build_inventory(
    manifest_dir: str | Path,
    processed_root: str | Path,
) -> list[dict[str, str | int]]:
    """Build inventory rows from accepted manifests.

    Solo entran sesiones cuyo ``acceptance.valid`` es verdadero. Un manifiesto
    inválido, un piloto excluido o un directorio suelto en ``processed/`` no
    forma parte del inventario.
    """
    rows: list[dict[str, str | int]] = []
    for path in sorted(Path(manifest_dir).glob("*.yaml")):
        record = load_manifest_v2(path)
        if not record["acceptance"]["valid"]:
            continue
        logdir = Path(processed_root) / record["session_id"] / "zeek"
        row: dict[str, str | int] = {
            "session_id": record["session_id"],
            "label": record["label"],
            "provider": record.get("model_provider") or "",
            "scenario": record.get("scenario_family") or record.get("control_id") or "",
            "route": record.get("access_path") or "",
        }
        for column, filename in LOG_FILES.items():
            row[column] = count_rows(logdir / filename)
        rows.append(row)
    rows.sort(key=lambda item: str(item["session_id"]))
    return rows


def write_inventory(rows: list[dict[str, str | int]], path: str | Path) -> Path:
    """Write the inventory snapshot as TSV."""
    destination = Path(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with destination.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=INVENTORY_COLUMNS, delimiter="\t")
        writer.writeheader()
        writer.writerows(rows)
    return destination
