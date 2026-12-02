"""Backfill de metadatos derivados.

Cubre §7.4, §11.3 y el punto 36 de §21: el backfill rellena hashes y
procedencia, no inventa datos y repetirlo no cambia el resultado.
"""

from __future__ import annotations

import jsonschema
import pytest

from aigate.capture.backfill import (
    backfill_directory,
    backfill_record,
    extract_reported_model,
)
from aigate.capture.integrity import IntegrityError, hash_logs
from aigate.capture.migrate import load_manifest_v2, write_manifest_v2
from tests.unit.synthetic import conn_row, make_session, ssl_row


def record(session_id: str = "agent-1") -> dict:
    return {
        "schema_version": 2,
        "capture_id": session_id,
        "session_id": session_id,
        "capture_kind": "agent",
        "phase": "main",
        "label": "AGENT_ASSOCIATED_SESSION",
        "scenario_family": "F1",
        "generation_method": "test",
        "model_provider": "deepseek",
        "model_name": "DeepSeek-V4.1-Flash",
        "agent_client": "opencode",
        "access_path": "direct_deepseek_api",
        "gateway_provider": None,
        "network_service": "deepseek_api",
        "route_id": "deepseek_direct",
        "labelling_rules_version": 1,
        "flow_provenance_counts": {},
        "logs_sha256": None,
        "acceptance": {
            "valid": True,
            "reason": None,
            "accepted_at_utc": None,
            "source": "pipeline",
        },
        "anomalies": [],
        "metadata_sources": ["user_confirmed_experiment_contract"],
    }


def build_session(root) -> None:
    make_session(
        root,
        "agent-1",
        [
            conn_row("100.0", "C1", "93.184.216.34"),
            conn_row("101.0", "C2", "10.203.1.1"),
            conn_row("102.0", "C3", "203.0.113.9"),
        ],
        ssl_rows=[ssl_row("100.0", "C1", "api.deepseek.com")],
    )


def test_backfill_fills_hashes_and_exhaustive_provenance(tmp_path) -> None:
    processed = tmp_path / "processed"
    build_session(processed)

    updated = backfill_record(record(), processed)

    assert set(updated["logs_sha256"]) == {"conn.log", "ssl.log"}
    assert updated["logs_sha256"] == hash_logs(processed / "agent-1" / "zeek")
    assert sum(updated["flow_provenance_counts"].values()) == 3
    assert updated["flow_provenance_counts"]["PROVIDER_API"] == 1
    assert updated["flow_provenance_counts"]["TOOL_LOCAL"] == 1
    assert updated["flow_provenance_counts"]["UNKNOWN_IN_SESSION"] == 1
    assert "AGENT_TOOL_MCP" not in updated["flow_provenance_counts"]
    assert "provenance_rules_v1" in updated["metadata_sources"]


def test_backfill_never_invents_provider_fields(tmp_path) -> None:
    processed = tmp_path / "processed"
    build_session(processed)
    control = record()
    control.update(
        {
            "capture_kind": "control",
            "phase": "control",
            "label": "BACKGROUND_NOISE",
            "control_id": "N-01",
            "scenario_family": None,
            "model_provider": None,
            "model_name": None,
            "agent_client": None,
            "access_path": None,
            "gateway_provider": None,
            "network_service": None,
            "route_id": None,
        }
    )

    updated = backfill_record(control, processed)

    assert updated["model_provider"] is None
    assert updated["model_name"] is None
    assert updated["agent_client"] is None
    assert updated["route_id"] is None
    assert sum(updated["flow_provenance_counts"].values()) == 3


def test_backfill_directory_is_idempotent(tmp_path) -> None:
    processed = tmp_path / "processed"
    build_session(processed)
    manifests = tmp_path / "manifests"
    path = manifests / "agent-1.yaml"
    write_manifest_v2(path, record())

    first = backfill_directory(manifests, processed)
    payload = path.read_bytes()
    second = backfill_directory(manifests, processed)

    assert first == [path]
    assert second == []
    assert path.read_bytes() == payload
    assert load_manifest_v2(path)["logs_sha256"] is not None


def test_backfill_requires_existing_logs(tmp_path) -> None:
    with pytest.raises(IntegrityError):
        backfill_record(record("missing"), tmp_path / "processed")


def test_reported_model_is_extracted_from_opencode_stderr(tmp_path) -> None:
    stderr = tmp_path / "stderr"
    stderr.write_text("building\n> build · deepseek-flash\n", encoding="utf-8")

    assert extract_reported_model(stderr) == "deepseek-flash"


def test_reported_model_is_extracted_from_codex_stderr(tmp_path) -> None:
    stderr = tmp_path / "stderr"
    stderr.write_text("session start\nmodel: gpt-6.2-sol\n", encoding="utf-8")

    assert extract_reported_model(stderr) == "gpt-6.2-sol"


def test_reported_model_is_none_when_absent_or_ambiguous(tmp_path) -> None:
    absent = tmp_path / "absent"
    absent.write_text("no model line here\n", encoding="utf-8")
    ambiguous = tmp_path / "ambiguous"
    ambiguous.write_text("> build · step-5\n> build · deepseek-flash\n", encoding="utf-8")

    assert extract_reported_model(absent) is None
    assert extract_reported_model(ambiguous) is None
    assert extract_reported_model(tmp_path / "does-not-exist") is None


def test_backfill_records_the_raw_model_and_its_source(tmp_path) -> None:
    processed = tmp_path / "processed"
    build_session(processed)
    raw = tmp_path / "raw" / "agent-1"
    raw.mkdir(parents=True)
    (raw / "command.stderr").write_text("> build · deepseek-flash\n", encoding="utf-8")

    updated = backfill_record(record(), processed, raw_root=tmp_path / "raw")

    assert updated["model_reported_raw"] == "deepseek-flash"
    assert "command_stderr_backfill" in updated["metadata_sources"]
    assert "model_reported_not_recorded_by_client" not in updated["anomalies"]


def test_backfill_declares_when_the_client_did_not_report_the_model(tmp_path) -> None:
    processed = tmp_path / "processed"
    build_session(processed)
    raw = tmp_path / "raw" / "agent-1"
    raw.mkdir(parents=True)
    (raw / "command.stderr").write_text("no model line\n", encoding="utf-8")

    updated = backfill_record(record(), processed, raw_root=tmp_path / "raw")

    assert updated["model_reported_raw"] is None
    assert "model_reported_not_recorded_by_client" in updated["anomalies"]


def test_backfill_preserves_route_contract(tmp_path) -> None:
    processed = tmp_path / "processed"
    build_session(processed)
    broken = record()
    broken["model_provider"] = "opencode"

    with pytest.raises(jsonschema.ValidationError):
        write_manifest_v2(tmp_path / "broken.yaml", broken)
