#!/usr/bin/env python3
"""Saneamiento del dataset: migración, backfill, verificación e inventario.

No requiere privilegios ni ejecuta Zeek. No modifica evidencia original: los
manifiestos v1 quedan donde están y el pipeline pasa a leer ``data/manifests/v2``.

Uso:
    python scripts/sanitize_dataset.py all
    python scripts/sanitize_dataset.py migrate
    python scripts/sanitize_dataset.py controls
    python scripts/sanitize_dataset.py backfill
    python scripts/sanitize_dataset.py inventory
    python scripts/sanitize_dataset.py verify
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from aigate.capture.backfill import backfill_directory, control_record  # noqa: E402
from aigate.capture.integrity import IntegrityError, verify_logs  # noqa: E402
from aigate.capture.inventory import build_inventory, write_inventory  # noqa: E402
from aigate.capture.migrate import (  # noqa: E402
    load_manifest_v2,
    migrate_file,
    write_manifest_v2,
)

V1_DIR = Path("data/manifests")
V2_DIR = Path("data/manifests/v2")
CONTROLS_DIR = Path("data/raw/controls")
PROCESSED = Path("data/processed")
INVENTORY = Path("data/processed/dataset_sessions.tsv")


def migrate() -> int:
    sources = [
        path for path in sorted(V1_DIR.glob("*.yaml")) if path.parent == V1_DIR and path.is_file()
    ]
    for path in sources:
        migrate_file(path, V2_DIR)
    print(f"Manifiestos v1 migrados: {len(sources)} → {V2_DIR}")
    return len(sources)


def controls() -> int:
    written = 0
    for directory in sorted(CONTROLS_DIR.iterdir()):
        metadata = directory / "control.tsv"
        if not metadata.is_file():
            continue
        record = control_record(directory, PROCESSED)
        write_manifest_v2(V2_DIR / f"{record['session_id']}.yaml", record)
        written += 1
    print(f"Manifiestos v2 de control generados: {written}")
    return written


def materialize() -> int:
    """Generate Zeek logs for accepted sessions that do not have them yet.

    Es el único paso que ejecuta Zeek, y solo sobre PCAP ya capturados. No
    modifica manifiestos ni el inventario.
    """
    created = 0
    for path in sorted(V2_DIR.glob("*.yaml")):
        record = load_manifest_v2(path)
        logdir = PROCESSED / record["session_id"] / "zeek"
        if (logdir / "conn.log").is_file():
            continue
        pcap = Path(record.get("pcap_file") or "")
        if not pcap.is_file():
            print(f"OMITIDO {record['session_id']}: sin PCAP en {pcap}")
            continue
        logdir.mkdir(parents=True, exist_ok=True)
        subprocess.run(["zeek", "-C", "-r", str(pcap), "local"], cwd=logdir, check=True)
        created += 1
    print(f"Sesiones materializadas con Zeek: {created}")
    return created


def backfill() -> int:
    changed = backfill_directory(V2_DIR, PROCESSED)
    print(f"Manifiestos actualizados por backfill: {len(changed)}")
    return len(changed)


def inventory() -> int:
    rows = build_inventory(V2_DIR, PROCESSED)
    write_inventory(rows, INVENTORY)
    print(f"Inventario escrito: {INVENTORY} ({len(rows)} sesiones)")
    return len(rows)


def verify() -> int:
    failures = 0
    manifests = sorted(V2_DIR.glob("*.yaml"))
    for path in manifests:
        record = load_manifest_v2(path)
        expected = record.get("logs_sha256")
        if not expected:
            print(f"FALLO {path.stem}: sin logs_sha256")
            failures += 1
            continue
        try:
            verify_logs(PROCESSED / record["session_id"] / "zeek", expected)
        except IntegrityError as error:
            print(f"FALLO {path.stem}: {error}")
            failures += 1
    print(f"Verificados {len(manifests)} manifiestos v2, fallos: {failures}")
    return failures


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "action",
        choices=("all", "migrate", "controls", "materialize", "backfill", "inventory", "verify"),
        nargs="?",
        default="all",
    )
    action = parser.parse_args().action

    if action in ("all", "migrate"):
        migrate()
    if action in ("all", "controls"):
        controls()
    if action in ("all", "materialize"):
        materialize()
    if action in ("all", "backfill"):
        backfill()
    if action in ("all", "inventory"):
        inventory()
    if action in ("all", "verify"):
        return 1 if verify() else 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
