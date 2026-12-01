"""Review captures and build the private AIGate dataset inventory."""

import hashlib
import os
import re
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

import yaml

from aigate.capture.inventory import build_inventory, write_inventory
from aigate.capture.manifest import load_manifest


def select_lot(family: str, repetition: int, routes: tuple[str, ...]) -> list[tuple]:
    selected = {}
    for path in sorted(Path("data/manifests").glob("*.yaml")):
        row = load_manifest(path)
        if (row["phase"], row["scenario_family"], row["repetition"]) != (
            "main",
            family,
            repetition,
        ):
            continue
        if row["success"] and row["exit_code"] == 0 and not row["timeout_hit"]:
            route = row["agent_provider"] if row["agent_provider"] != "deepseek" else row["plan"]
            if route in routes:
                selected[route] = (path, row)

    missing = set(routes) - selected.keys()
    if missing:
        sys.exit(f"Faltan capturas exitosas de {family} r{repetition}: {sorted(missing)}")

    for key in ("task_prompt_sha256", "fixture_sha256"):
        if len({row[key] for _, row in selected.values()}) != 1:
            sys.exit(f"Los manifiestos deben compartir {key}")

    return [selected[route] for route in routes]


def verify_pcap(path: Path, row: dict) -> Path:
    pcap = Path(row["pcap_file"]).resolve()
    with pcap.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != row["pcap_sha256"]:
            sys.exit(f"SHA-256 del PCAP incorrecto: {path.stem}")
    return pcap


def review(family: str, repetition: int, routes: tuple[str, ...]) -> None:
    result_file = {"F1": "summary.md", "F2": "fix.md", "F3": "report.md"}[family]
    for path, row in select_lot(family, repetition, routes):
        workspace = Path("data/work") / path.stem
        pcap = verify_pcap(path, row)
        result = (workspace / result_file).read_text(encoding="utf-8")
        if family == "F1":
            if len(re.findall(r"^\s*[-*+]\s+\S", result, re.M)) != 5:
                sys.exit(f"El resumen debe contener cinco viñetas: {path.stem}")
            original = Path("fixtures/workspace/input.txt").read_bytes()
            if (workspace / "input.txt").read_bytes() != original:
                sys.exit(f"input.txt fue modificado: {path.stem}")
        elif family == "F2":
            original = Path("fixtures/workspace/test_buggy_stats.py").read_bytes()
            if (workspace / "test_buggy_stats.py").read_bytes() != original:
                sys.exit(f"El archivo de tests fue modificado: {path.stem}")
            subprocess.run(
                [
                    sys.executable,
                    "-B",
                    "-m",
                    "pytest",
                    "-q",
                    "-p",
                    "no:cacheprovider",
                    "test_buggy_stats.py",
                ],
                cwd=workspace,
                check=True,
            )
        output = Path(row["zeek_logdir"])
        output.mkdir(parents=True, exist_ok=True)
        subprocess.run(["zeek", "-C", "-r", str(pcap), "local"], cwd=output, check=True)
        if not (output / "conn.log").is_file():
            sys.exit(f"Zeek no generó conn.log: {path.stem}")
        print(f"\n{path.stem}\n{result}\nZeek: {output}", flush=True)


def accept(session: str) -> None:
    if session != Path(session).name or not session:
        raise SystemExit("ID inválido")
    path = Path("data/manifests") / f"{session}.yaml"
    write_acceptance(path, acceptance(path, load_manifest(path)))


def acceptance(path: Path, record: dict) -> dict:
    """Return the accepted version of a manifest as a structured object.

    Sustituye a las sustituciones textuales: se parsea el YAML, se cambian dos
    claves y se valida contra el esquema antes de escribir.
    """
    if row_rejected(record):
        sys.exit(f"La sesión no cumple los requisitos para aceptar un positivo: {path.stem}")
    state = (record["valid"], record["invalidation_reason"])
    if state not in ((False, "pending-review"), (True, None)):
        sys.exit(f"El estado inicial del manifiesto requiere revisión manual: {path.stem}")
    updated = dict(record)
    updated["valid"] = True
    updated["invalidation_reason"] = None
    return updated


def row_rejected(record: dict) -> bool:
    """True when the session cannot become an accepted positive."""
    return (
        record["phase"] != "main"
        or record["exit_code"] != 0
        or not record["success"]
        or record["timeout_hit"]
    )


def accept_matrix(repetition: str, routes: tuple[str, ...], families: tuple[str, ...]) -> None:
    repetitions = tuple(range(1, 10)) if repetition == "all" else (int(repetition),)
    pending = []
    for family in families:
        for index in repetitions:
            for path, row in select_lot(family, index, routes):
                verify_pcap(path, row)
                if not row["valid"]:
                    pending.append((path, acceptance(path, row)))
    for path, record in pending:
        write_acceptance(path, record)
    print(f"Manifiestos aceptados en esta ejecución: {len(pending)}")


def write_acceptance(path: Path, record: dict) -> None:
    """Validate and write the manifest atomically."""
    payload = yaml.safe_dump(record, sort_keys=True, allow_unicode=True)
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=path.parent, delete=False
    ) as stream:
        staged = Path(stream.name)
        stream.write(payload)
        stream.flush()
        os.fsync(stream.fileno())
    try:
        revised = load_manifest(staged)
        if not revised["valid"] or revised["invalidation_reason"] is not None:
            raise SystemExit("El estado inicial del manifiesto requiere revisión manual")
        os.replace(staged, path)
    finally:
        staged.unlink(missing_ok=True)


def inventory() -> None:
    """Regenerate the inventory snapshot.

    Read-only sobre los artefactos: no ejecuta Zeek, no crea logs, no modifica
    manifiestos ni la aceptación de ninguna sesión.
    """
    manifest_dir = Path("data/manifests/v2")
    if not manifest_dir.is_dir() or not any(manifest_dir.glob("*.yaml")):
        sys.exit("No hay manifiestos v2. Ejecuta: python scripts/sanitize_dataset.py all")
    rows = build_inventory(manifest_dir, Path("data/processed"))
    output = write_inventory(rows, Path("data/processed/dataset_sessions.tsv"))
    totals = Counter(row["label"] for row in rows)
    print(f"Sesiones inventariadas por etiqueta: {dict(totals)}")
    print(f"Inventario privado: {output}")


if __name__ == "__main__":
    action, *args = sys.argv[1:]
    if action == "review":
        review(args[0], int(args[1]), tuple(args[2:]))
    elif action == "accept":
        accept(args[0])
    elif action == "accept-matrix":
        repetition, route_count, *groups = args
        split = int(route_count)
        accept_matrix(repetition, tuple(groups[:split]), tuple(groups[split:]))
    elif action == "inventory":
        inventory()
    else:
        sys.exit(f"Acción desconocida: {action}")
