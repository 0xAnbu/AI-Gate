"""Backfill determinista de metadatos derivados.

Rellena dos campos que el manifiesto no puede calcular en el momento de la
captura, porque dependen de artefactos posteriores:

* ``logs_sha256``: existe después de que Zeek escriba los logs;
* ``flow_provenance_counts``: existe después de clasificar los flujos.

Reglas: no reprocesa PCAP, no toca evidencia original, no inventa datos y es
idempotente. Un campo que no se puede demostrar queda ``None`` o
``UNKNOWN_IN_SESSION``.
"""

from __future__ import annotations

import csv
import re
from pathlib import Path
from typing import Any

from aigate.capture.integrity import IntegrityError, hash_logs
from aigate.capture.migrate import load_manifest_v2, write_manifest_v2
from aigate.capture.provenance import (
    as_counts_dict,
    assert_exhaustive,
    classify_session,
    load_rules,
)
from aigate.features.zeek import read_log_or_empty

CONTROL_LABELS = {
    "BACKGROUND_NOISE",
    "NON_AGENT_REFERENCE_SESSION",
    "AUTOMATION_NON_AI",
    "HUMAN_REFERENCE",
    "CLIENT_RUNTIME_IDLE",
}

#: Lo que cada cliente imprime en ``command.stderr`` cuando informa del modelo.
#: OpenCode escribe ``> build · deepseek-flash``; Codex escribe ``model: ...``.
MODEL_PATTERNS = (
    re.compile(r">\s*build\s*·\s*(?P<model>[A-Za-z0-9._:/-]+)"),
    re.compile(r"^\s*model:\s*(?P<model>[A-Za-z0-9._:/-]+)\s*$", re.MULTILINE),
)


def extract_reported_model(stderr_path: str | Path) -> str | None:
    """Return the model a client printed, or ``None`` if it is not unambiguous.

    No se adivina: si el fichero no existe, no contiene la línea o contiene dos
    valores distintos, el resultado es ``None``.
    """
    source = Path(stderr_path)
    if not source.is_file():
        return None
    text = source.read_text(encoding="utf-8", errors="replace")
    found = {match.group("model") for pattern in MODEL_PATTERNS for match in pattern.finditer(text)}
    if len(found) != 1:
        return None
    return found.pop()


def session_logdir(record: dict[str, Any], processed_root: str | Path) -> Path:
    """Return the Zeek log directory of a session."""
    return Path(processed_root) / record["session_id"] / "zeek"


def backfill_record(
    record: dict[str, Any],
    processed_root: str | Path,
    rules: dict[str, Any] | None = None,
    raw_root: str | Path = Path("data/raw"),
) -> dict[str, Any]:
    """Return a copy of ``record`` with the derived metadata filled in.

    Raises:
        IntegrityError: if the logs are missing.
    """
    active_rules = rules if rules is not None else load_rules()
    logdir = session_logdir(record, processed_root)
    try:
        digests = hash_logs(logdir)
    except IntegrityError as error:
        raise IntegrityError(f"{record['session_id']}: {error}") from error

    conn = read_log_or_empty(logdir, "conn.log")
    ssl = read_log_or_empty(logdir, "ssl.log")
    counts = classify_session(
        conn.rows, ssl.rows, route_id=record.get("route_id"), rules=active_rules
    )
    assert_exhaustive(counts, len(conn.rows))

    updated = dict(record)
    updated["logs_sha256"] = digests
    updated["flow_provenance_counts"] = as_counts_dict(counts)
    sources = list(updated.get("metadata_sources") or [])
    for source in ("zeek_logs_hashed_after_acceptance", "provenance_rules_v1"):
        if source not in sources:
            sources.append(source)

    anomalies = [
        item
        for item in updated.get("anomalies") or []
        if item != "model_reported_not_recorded_by_client"
    ]
    if updated.get("capture_kind") == "agent":
        reported = updated.get("model_reported_raw")
        if reported is None:
            reported = extract_reported_model(
                Path(raw_root) / record["session_id"] / "command.stderr"
            )
            if reported is None:
                anomalies.append("model_reported_not_recorded_by_client")
            elif "command_stderr_backfill" not in sources:
                sources.append("command_stderr_backfill")
        updated["model_reported_raw"] = reported

    updated["metadata_sources"] = sources
    updated["anomalies"] = anomalies
    return updated


def backfill_directory(
    manifest_dir: str | Path,
    processed_root: str | Path,
    rules: dict[str, Any] | None = None,
) -> list[Path]:
    """Backfill every v2 manifest in ``manifest_dir``, writing only changes."""
    active_rules = rules if rules is not None else load_rules()
    written = []
    for path in sorted(Path(manifest_dir).glob("*.yaml")):
        record = load_manifest_v2(path)
        updated = backfill_record(record, processed_root, active_rules)
        if updated == record:
            continue
        write_manifest_v2(path, updated)
        written.append(path)
    return written


def control_record(
    control_dir: str | Path,
    processed_root: str | Path,
) -> dict[str, Any]:
    """Build a v2 manifest for a control session from ``control.tsv``.

    Solo se usa información demostrable: identificador, etiqueta, timestamps,
    hash del PCAP y método declarado. Lo que no consta queda ``None`` con la
    anomalía correspondiente; nunca se rellena con un proveedor ficticio.
    """
    directory = Path(control_dir)
    metadata = directory / "control.tsv"
    with metadata.open(encoding="utf-8", newline="") as handle:
        row = next(csv.DictReader(handle, delimiter="\t"))
    label = row["label"]
    if label not in CONTROL_LABELS:
        raise ValueError(f"{directory.name}: etiqueta de control desconocida {label!r}")

    declared_client = (row.get("agent_client") or "").strip()
    canonical_client = {
        "codex": "codex",
        "claude": "claude-code",
        "claude-code": "claude-code",
        "opencode": "opencode",
    }.get(declared_client)

    # El identificador canónico es N-NN; una variante (`N-06-manual`) se queda en
    # la descripción, no en el id del manifiesto.
    raw_id = (row["control_id"] or "").strip()
    match = re.fullmatch(r"(N-[0-9]{2})(?:-([a-z0-9-]+))?", raw_id)
    if match is None:
        raise ValueError(f"{directory.name}: control_id inválido {raw_id!r}")
    control_id, variant = match.group(1), match.group(2)
    description = row["method"]
    if variant:
        description = f"{description}; variante: {variant}"

    session_id = directory.name
    anomalies = [
        "source_namespace_not_recorded",
        "host_and_namespace_ips_not_recorded",
    ]
    if canonical_client is None:
        anomalies.append("agent_client_not_recorded_structured")
    return {
        "schema_version": 2,
        "capture_id": session_id,
        "session_id": session_id,
        "capture_kind": "control",
        "phase": "control",
        "label": label,
        "scenario_id": None,
        "scenario_family": None,
        "control_id": control_id,
        "description": description,
        "generation_method": "control_script",
        "tool_usage": None,
        "model_provider": None,
        "model_name": None,
        "model_reported_raw": None,
        "agent_client": canonical_client,
        "agent_client_raw": declared_client or None,
        "client_version": None,
        "access_path": None,
        "gateway_provider": None,
        "network_service": None,
        "route_id": None,
        "start_timestamp": row["started_utc"],
        "end_timestamp": row["ended_utc"],
        "source_namespace": None,
        "pcap_file": str(directory / "session.pcap"),
        "pcap_sha256": row["pcap_sha256"],
        "logs_sha256": None,
        "zeek_logdir": str(Path(processed_root) / session_id / "zeek"),
        "zeek_version": None,
        "packets": None,
        "bytes": None,
        "duration_s": None,
        "exit_code": None,
        "success": True,
        "timeout_hit": False,
        "repetition": None,
        "fixture_id": None,
        "task_prompt_sha256": None,
        "fixture_sha256": None,
        "created_at_utc": row["ended_utc"],
        "contains_credentials": False,
        "publishable": False,
        "labelling_rules_version": 1,
        "flow_provenance_counts": {},
        "acceptance": {
            "valid": True,
            "reason": "accepted_by_control_procedure",
            "accepted_at_utc": row["ended_utc"],
            "source": "backfill",
        },
        "anomalies": anomalies,
        "metadata_sources": [
            "control_tsv",
            "control_pcap_sha256",
            "documented_control_procedure",
        ],
        "raw_manifest_version": None,
    }
