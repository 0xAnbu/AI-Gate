"""Review captures and build the private AIGate dataset inventory."""

import csv
import hashlib
import os
import re
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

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
    row = load_manifest(path)
    write_acceptance(path, acceptance_text(path, row))


def acceptance_text(path: Path, row: dict) -> str:
    if row["phase"] != "main" or row["exit_code"] != 0 or not row["success"] or row["timeout_hit"]:
        sys.exit(f"La sesión no cumple los requisitos para aceptar un positivo: {path.stem}")
    if (row["valid"], row["invalidation_reason"]) not in ((False, "pending-review"), (True, None)):
        sys.exit(f"El estado inicial del manifiesto requiere revisión manual: {path.stem}")
    text = path.read_text(encoding="utf-8")
    text = text.replace("\nvalid: false\n", "\nvalid: true\n", 1)
    return text.replace(
        "\ninvalidation_reason: pending-review\n", "\ninvalidation_reason: null\n", 1
    )


def accept_matrix(repetition: str, routes: tuple[str, ...], families: tuple[str, ...]) -> None:
    repetitions = (1, 2, 3) if repetition == "all" else (int(repetition),)
    pending = []
    for family in families:
        for index in repetitions:
            for path, row in select_lot(family, index, routes):
                verify_pcap(path, row)
                text = acceptance_text(path, row)
                if not row["valid"]:
                    pending.append((path, text))
    for path, text in pending:
        write_acceptance(path, text)
    print(f"Manifiestos aceptados en esta ejecución: {len(pending)}")


def write_acceptance(path: Path, text: str) -> None:
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=path.parent, delete=False
    ) as stream:
        staged = Path(stream.name)
        stream.write(text)
    try:
        revised = load_manifest(staged)
        if not revised["valid"] or revised["invalidation_reason"] is not None:
            raise SystemExit("El estado inicial del manifiesto requiere revisión manual")
        os.replace(staged, path)
    finally:
        staged.unlink(missing_ok=True)


def count_records(path):
    if not path.is_file():
        return 0
    return sum(
        bool(line.strip()) and not line.startswith("#")
        for line in path.read_text(encoding="utf-8").splitlines()
    )


def counts(directory):
    return [count_records(directory / f"{name}.log") for name in ("conn", "dns", "ssl", "http")]


def inventory() -> None:
    rows = []
    main_states = Counter()
    for path in sorted(Path("data/manifests").glob("*.yaml")):
        manifest = load_manifest(path)
        if manifest["phase"] != "main":
            continue
        main_states["aceptada" if manifest["valid"] else "pendiente o excluida"] += 1
        if manifest["valid"]:
            rows.append(
                [
                    path.stem,
                    manifest["session_label"],
                    manifest["agent_provider"],
                    manifest["scenario_family"],
                    manifest["plan"] or "",
                    *counts(Path(manifest["zeek_logdir"])),
                ]
            )

    control_folder = Path("data/raw/controls")
    try:
        control_sessions = sorted(control_folder.iterdir()) if control_folder.exists() else []
    except PermissionError as error:
        sys.exit(f"No se pueden leer los controles en {control_folder}: {error.strerror}")
    for session in control_sessions:
        metadata = session / "control.tsv"
        if not metadata.is_file():
            continue
        with metadata.open(encoding="utf-8") as stream:
            control = next(csv.DictReader(stream, delimiter="\t"))
        pcap = (metadata.parent / "session.pcap").resolve()
        with pcap.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != control["pcap_sha256"]:
                raise SystemExit(f"SHA-256 del control incorrecto: {metadata.parent.name}")
        logs = Path("data/processed") / metadata.parent.name / "zeek"
        logs.mkdir(parents=True, exist_ok=True)
        subprocess.run(["zeek", "-C", "-r", str(pcap), "local"], cwd=logs, check=True)
        rows.append(
            [metadata.parent.name, control["label"], "", control["control_id"], "", *counts(logs)]
        )

    output = Path("data/processed/dataset_sessions.tsv")
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, delimiter="\t")
        writer.writerow(
            ["session_id", "label", "provider", "scenario", "route", "conn", "dns", "tls", "http"]
        )
        writer.writerows(rows)

    totals = Counter(row[1] for row in rows)
    print(f"Sesiones main: {dict(main_states)}")
    print(f"Sesiones inventariadas por etiqueta: {dict(totals)}")
    print(f"Inventario privado: {output}")
    card = Path("docs/DATASET_CARD.md")
    if not card.exists():
        with card.open("x", encoding="utf-8") as stream:
            stream.write("# AIGate Dataset Card\n\n")
            stream.write("## Tamaño provisional\n\n")
            for label, amount in sorted(totals.items()):
                stream.write(f"- `{label}`: {amount} sesiones inventariadas.\n")
            stream.write(
                "\n## Revisión pendiente\n\n"
                "- Confirmar qué intentos de control se incluyen y justificar exclusiones.\n"
                "- Resumir sesiones por escenario, cliente y repetición.\n"
                "- Documentar sesiones sin tráfico, anomalías y limitaciones de atribución.\n"
                "- Describir la separación por sesión para evitar fugas entre conjuntos.\n"
                "- Publicar únicamente estadísticas agregadas y metadatos saneados.\n"
            )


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
