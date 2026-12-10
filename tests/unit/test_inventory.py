"""Inventario: único punto de entrada de selección.

Cubre los puntos 27 a 29 de §21: solo se carga el inventario, los directorios
extra se ignoran y los pilotos quedan fuera.
"""

from __future__ import annotations

import pytest

from aigate.capture.inventory import build_inventory, count_rows, write_inventory
from aigate.capture.migrate import write_manifest_v2
from aigate.features.dataset import DatasetError, build_dataset, load_inventory
from tests.unit.synthetic import conn_row, make_session
from tests.unit.synthetic import write_inventory as write_tsv


def sessions() -> list[dict[str, str]]:
    return [
        {"session_id": "agent-1", "label": "AGENT_ASSOCIATED_SESSION", "conn": "2"},
        {"session_id": "control-1", "label": "BACKGROUND_NOISE", "conn": "1"},
    ]


def v2_record(session_id: str, label: str) -> dict:
    return {
        "schema_version": 2,
        "capture_id": session_id,
        "session_id": session_id,
        "capture_kind": "control" if label != "AGENT_ASSOCIATED_SESSION" else "agent",
        "phase": "main",
        "label": label,
        "control_id": "N-01" if label == "BACKGROUND_NOISE" else None,
        "scenario_family": None if label == "BACKGROUND_NOISE" else "F1",
        "generation_method": "test",
        "labelling_rules_version": 1,
        "flow_provenance_counts": {},
        "acceptance": {
            "valid": True,
            "reason": None,
            "accepted_at_utc": None,
            "source": "backfill",
        },
        "anomalies": [],
        "model_provider": None,
    }


def test_load_inventory_reads_the_tsv(tmp_path) -> None:
    path = write_tsv(tmp_path / "dataset_sessions.tsv", sessions())

    loaded = load_inventory(path)

    assert [row["session_id"] for row in loaded] == ["agent-1", "control-1"]
    assert loaded[0]["label"] == "AGENT_ASSOCIATED_SESSION"


def test_extra_processed_directory_is_ignored(tmp_path) -> None:
    processed = tmp_path / "processed"
    make_session(processed, "agent-1", [conn_row("100.0", "C1", "93.184.216.34")])
    make_session(processed, "control-1", [conn_row("100.0", "D1", "1.1.1.1", resp_port="53")])
    # Directorio que no está en el inventario: ni piloto declarado, solo ruido.
    make_session(
        processed,
        "orphan-session",
        [conn_row("100.0", "U1", "198.51.100.1"), conn_row("101.0", "U2", "198.51.100.2")],
    )
    inventory = load_inventory(write_tsv(tmp_path / "inventory.tsv", sessions()))

    X, y, groups = build_dataset(inventory, processed)

    assert set(groups) == {"agent-1", "control-1"}
    assert "orphan-session" not in set(groups)
    assert len(X) == 2


def test_pilot_sessions_are_excluded_from_the_inventory(tmp_path) -> None:
    processed = tmp_path / "processed"
    make_session(processed, "agent-1", [conn_row("100.0", "C1", "93.184.216.34")])
    make_session(processed, "control-1", [conn_row("100.0", "D1", "1.1.1.1", resp_port="53")])
    manifests = tmp_path / "manifests"
    write_manifest_v2(manifests / "agent-1.yaml", v2_record("agent-1", "AGENT_ASSOCIATED_SESSION"))
    write_manifest_v2(manifests / "control-1.yaml", v2_record("control-1", "BACKGROUND_NOISE"))

    pilot = v2_record("pilot-1", "AGENT_ASSOCIATED_SESSION")
    pilot["acceptance"] = {
        "valid": False,
        "reason": "pending-review",
        "accepted_at_utc": None,
        "source": "backfill",
    }
    write_manifest_v2(manifests / "pilot-1.yaml", pilot)
    make_session(processed, "pilot-1", [conn_row("100.0", "P1", "93.184.216.34")])

    rows = build_inventory(manifests, processed)

    assert [row["session_id"] for row in rows] == ["agent-1", "control-1"]


def test_inventory_counts_come_from_existing_logs(tmp_path) -> None:
    processed = tmp_path / "processed"
    logdir = make_session(
        processed,
        "agent-1",
        [conn_row("100.0", "C1", "93.184.216.34"), conn_row("101.0", "C2", "10.203.1.1")],
    )
    manifests = tmp_path / "manifests"
    write_manifest_v2(manifests / "agent-1.yaml", v2_record("agent-1", "AGENT_ASSOCIATED_SESSION"))

    rows = build_inventory(manifests, processed)
    output = write_inventory(rows, tmp_path / "dataset_sessions.tsv")

    assert rows == [
        {
            "session_id": "agent-1",
            "label": "AGENT_ASSOCIATED_SESSION",
            "provider": "",
            "scenario": "F1",
            "route": "",
            "conn": 2,
            "dns": 0,
            "tls": 0,
            "http": 0,
        }
    ]
    assert output.read_text(encoding="utf-8").splitlines()[0].split("\t")[0] == "session_id"
    assert count_rows(logdir / "conn.log") == 2


def test_duplicate_session_is_rejected(tmp_path) -> None:
    path = write_tsv(
        tmp_path / "inventory.tsv",
        sessions() + [{"session_id": "agent-1", "label": "AGENT_ASSOCIATED_SESSION"}],
    )
    with pytest.raises(DatasetError, match="duplicada"):
        load_inventory(path)


def test_missing_inventory_raises(tmp_path) -> None:
    with pytest.raises(DatasetError):
        load_inventory(tmp_path / "missing.tsv")


def test_inventory_without_columns_raises(tmp_path) -> None:
    path = tmp_path / "bad.tsv"
    path.write_text("session_id\tlabel\n", encoding="utf-8")
    with pytest.raises(DatasetError, match="columnas"):
        load_inventory(path)
