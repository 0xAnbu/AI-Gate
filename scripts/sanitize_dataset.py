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
    """Migrate v1 manifests that do not have a v2 counterpart yet.

    No se rehace una migración ya escrita: el v1 es evidencia inmutable y el v2
    guarda el backfill. Para regenerar uno, borra su v2 y vuelve a ejecutar.
    """
    sources = [
        path for path in sorted(V1_DIR.glob("*.yaml")) if path.parent == V1_DIR and path.is_file()
    ]
    written = 0
    for path in sources:
        destination = V2_DIR / f"{path.stem}.yaml"
        if destination.is_file():
            continue
        migrate_file(path, V2_DIR)
        written += 1
    print(f"Manifiestos v1 migrados: {written} (ya migrados: {len(sources) - written}) → {V2_DIR}")
    return written


def controls() -> int:
    """Generate v2 manifests for controls that do not have one yet.

    No se rehace uno existente: el manifiesto guarda el backfill y el estado de
    aceptación, incluida una cuarentena por falta de tráfico.
    """
    written = existing = 0
    for directory in sorted(CONTROLS_DIR.iterdir()):
        metadata = directory / "control.tsv"
        if not metadata.is_file():
            continue
        destination = V2_DIR / f"{directory.name}.yaml"
        if destination.is_file():
            existing += 1
            continue
        record = control_record(directory, PROCESSED)
        write_manifest_v2(destination, record)
        written += 1
    print(f"Manifiestos v2 de control generados: {written} (ya existentes: {existing})")
    return written


def quarantine(path: Path, record: dict, reason: str) -> None:
    """Exclude a session from the dataset, recording why."""
    updated = dict(record)
    updated["acceptance"] = {
        "valid": False,
        "reason": reason,
        "accepted_at_utc": None,
        "source": "backfill",
    }
    anomalies = list(updated.get("anomalies") or [])
    if reason not in anomalies:
        anomalies.append(reason)
    updated["anomalies"] = anomalies
    write_manifest_v2(path, updated)


def materialize() -> int:
    """Generate Zeek logs for accepted sessions that do not have them yet.

    Es el único paso que ejecuta Zeek, y solo sobre PCAP ya capturados. No
    modifica manifiestos salvo para excluir una captura sin tráfico: una sesión
    sin flujos no es una muestra, es un hueco.
    """
    created = quarantined = 0
    for path in sorted(V2_DIR.glob("*.yaml")):
        record = load_manifest_v2(path)
        if not record["acceptance"]["valid"]:
            continue
        logdir = PROCESSED / record["session_id"] / "zeek"
        if (logdir / "conn.log").is_file():
            continue
        pcap = Path(record.get("pcap_file") or "").resolve()
        if not pcap.is_file():
            print(f"OMITIDO {record['session_id']}: sin PCAP en {pcap}")
            continue
        logdir.mkdir(parents=True, exist_ok=True)
        subprocess.run(["zeek", "-C", "-r", str(pcap), "local"], cwd=logdir, check=True)
        if not (logdir / "conn.log").is_file():
            print(f"EXCLUIDO {record['session_id']}: la captura no contiene flujos")
            quarantine(path, record, "no_traffic_captured")
            quarantined += 1
            continue
        created += 1
    print(f"Sesiones materializadas con Zeek: {created} (excluidas sin tráfico: {quarantined})")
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
    if not manifests:
        # Recorrer cero manifiestos no verifica nada: es un fallo, no un éxito.
        print(f"FALLO: sin manifiestos v2 en {V2_DIR}; nada verificado")
        return 1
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
