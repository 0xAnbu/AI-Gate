"""Artefacto de features: reconciliación, publicación atómica, relectura y reproducibilidad.

Laboratorio sintético completo (manifiestos v2 + logs + snapshot), ejecutado
desde el entry point normal en un directorio temporal sin privilegios.
"""

from __future__ import annotations

import hashlib
import json

import pandas as pd
import pytest

from aigate.capture.integrity import hash_logs
from aigate.capture.inventory import build_inventory, write_inventory
from aigate.capture.migrate import load_manifest_v2, write_manifest_v2
from aigate.features import schema as feature_schema
from aigate.features.dataset import DatasetError, build_dataset, load_inventory
from aigate.features.export import load_artifact, main
from tests.unit.synthetic import conn_row, make_session
from tests.unit.test_inventory import v2_record

AGENT = "AGENT_ASSOCIATED_SESSION"


def pcap_digest(name: str) -> str:
    return hashlib.sha256(name.encode()).hexdigest()


def make_lab(root, extra_agent_rows=()):
    processed, manifests = root / "processed", root / "manifests"
    agent_rows = [
        conn_row("170.0", "C170", "192.0.2.3", "8443", src="10.203.1.2", duration="7.0"),
        conn_row("100.0", "C100", "192.0.2.1", "443", src="10.203.1.2", duration="1.0"),
        conn_row("130.0", "C130", "10.203.1.1", "8080", src="10.203.1.2", duration="-"),
        *extra_agent_rows,
    ]
    make_session(processed, "agent-1", agent_rows)
    make_session(
        processed,
        "control-1",
        [conn_row("100.0", "D1", "1.1.1.1", "53", src="10.203.1.2", duration="0.5")],
    )
    for session_id, label in (("agent-1", AGENT), ("control-1", "BACKGROUND_NOISE")):
        record = v2_record(session_id, label)
        record["logs_sha256"] = hash_logs(processed / session_id / "zeek")
        record["pcap_sha256"] = pcap_digest(session_id)
        write_manifest_v2(manifests / f"{session_id}.yaml", record)
    inventory = root / "dataset_sessions.tsv"
    write_inventory(build_inventory(manifests, processed), inventory)
    return processed, manifests, inventory


def run(root, output, *extra) -> int:
    return main(
        [
            "--manifests",
            str(root / "manifests"),
            "--processed",
            str(root / "processed"),
            "--inventory",
            str(root / "dataset_sessions.tsv"),
            "--output",
            str(output),
            *extra,
        ]
    )


def test_round_trip_rebuilds_x_y_groups_and_context(tmp_path) -> None:
    processed, _, inventory = make_lab(tmp_path)
    output = tmp_path / "out" / "features"

    assert run(tmp_path, output) == 0
    X, y, groups, context, summary = load_artifact(output)
    X_mem, y_mem, groups_mem = build_dataset(load_inventory(inventory), processed)

    pd.testing.assert_frame_equal(X, X_mem)
    assert list(y) == list(y_mem) and list(groups) == list(groups_mem)
    assert tuple(X.columns) == feature_schema.MODEL_FEATURES
    assert {c: str(t) for c, t in X.dtypes.items()} == feature_schema.DTYPES
    # La fila sigue a su flujo tras escribir y releer.
    by_uid = dict(zip(context["uid"], X["flows_per_60s"], strict=True))
    assert by_uid == {"C170": 2, "C100": 1, "C130": 2, "D1": 1}
    assert list(context["direction"]) == ["outbound"] * 4
    assert list(context["label"]) == [AGENT, AGENT, AGENT, "BACKGROUND_NOISE"]
    assert context.loc[2, "unset_raw"] == "duration"
    assert summary["parameters"]["window_seconds"] == 60
    assert summary["quality"]["unset_before_zero"]["duration"] == 1


def test_second_run_is_identical_and_does_not_read_its_own_output(tmp_path) -> None:
    make_lab(tmp_path)
    # Salida dentro de processed/: no debe convertirse en una sesión más.
    output = tmp_path / "processed" / "features"

    assert run(tmp_path, output) == 0
    first = {name: (output / name).read_bytes() for name in ("features.tsv", "context.tsv")}
    summary_1 = json.loads((output / "summary.json").read_text())
    assert run(tmp_path, output) == 0
    summary_2 = json.loads((output / "summary.json").read_text())

    assert {name: (output / name).read_bytes() for name in first} == first
    assert summary_1["content_fingerprint"] == summary_2["content_fingerprint"]
    assert summary_2["quality"]["units"] == {"independent_sessions": 2, "flow_rows": 4}
    assert not list(output.parent.glob(".features.*"))


def test_failed_run_keeps_the_previous_valid_artifact(tmp_path) -> None:
    processed, _, _ = make_lab(tmp_path)
    output = tmp_path / "out" / "features"
    assert run(tmp_path, output) == 0
    before = (output / "features.tsv").read_bytes()

    # Manipulación de un log aceptado: la integridad debe bloquear la publicación.
    log = processed / "agent-1" / "zeek" / "conn.log"
    log.write_text(log.read_text().replace("7.0", "8.0"))

    assert run(tmp_path, output) == 1
    assert (output / "features.tsv").read_bytes() == before
    load_artifact(output)
    assert not list(output.parent.glob(".features.*"))


def test_snapshot_and_derived_selection_must_match(tmp_path) -> None:
    _, manifests, inventory = make_lab(tmp_path)
    record = load_manifest_v2(manifests / "control-1.yaml")
    record["acceptance"]["valid"] = False
    record["acceptance"]["reason"] = "pending-review"
    write_manifest_v2(manifests / "control-1.yaml", record)

    assert run(tmp_path, tmp_path / "out") == 1
    assert not (tmp_path / "out").exists()


def test_conn_count_mismatch_with_inventory_is_blocking(tmp_path, capsys) -> None:
    make_lab(tmp_path)
    inventory = tmp_path / "dataset_sessions.tsv"
    text = inventory.read_text().splitlines()
    fields = text[1].split("\t")
    fields[5] = "4"
    text[1] = "\t".join(fields)
    inventory.write_text("\n".join(text) + "\n")

    assert run(tmp_path, tmp_path / "out") == 1
    assert "conn" in capsys.readouterr().err


def test_same_capture_under_two_ids_is_blocking(tmp_path, capsys) -> None:
    _, manifests, _ = make_lab(tmp_path)
    record = load_manifest_v2(manifests / "control-1.yaml")
    record["pcap_sha256"] = pcap_digest("agent-1")
    write_manifest_v2(manifests / "control-1.yaml", record)

    assert run(tmp_path, tmp_path / "out") == 1
    assert "misma captura" in capsys.readouterr().err


def test_namespace_outside_the_perimeter_is_blocking(tmp_path, capsys) -> None:
    _, manifests, _ = make_lab(tmp_path)
    record = load_manifest_v2(manifests / "agent-1.yaml")
    record["ns_ip"] = "10.203.1.2/30"
    write_manifest_v2(manifests / "agent-1.yaml", record)

    assert run(tmp_path, tmp_path / "out", "--monitored-network", "10.99.0.0/24") == 1
    assert "fuera del perímetro" in capsys.readouterr().err
    assert run(tmp_path, tmp_path / "out") == 0


def test_link_perimeter_turns_the_fixture_flow_internal(tmp_path) -> None:
    make_lab(tmp_path)
    output = tmp_path / "out"

    assert run(tmp_path, output, "--monitored-network", "10.203.1.0/30") == 0
    _, _, _, context, summary = load_artifact(output)

    assert context.loc[context["uid"] == "C130", "direction"].item() == "internal"
    assert summary["parameters"]["monitored_networks"] == ["10.203.1.0/30"]


@pytest.mark.parametrize("target", ["features.tsv", "summary.json"])
def test_tampered_artifact_is_rejected_on_reload(tmp_path, target) -> None:
    make_lab(tmp_path)
    output = tmp_path / "out"
    assert run(tmp_path, output) == 0

    path = output / target
    path.write_text(path.read_text().replace("60", "30", 1))

    with pytest.raises(DatasetError):
        load_artifact(output)


def test_failure_during_swap_restores_the_previous_artifact(tmp_path, monkeypatch) -> None:
    import aigate.features.export as export

    make_lab(tmp_path)
    output = tmp_path / "out" / "features"
    assert run(tmp_path, output) == 0
    before = (output / "features.tsv").read_bytes()
    real_rename = export.os.rename

    def failing_rename(source, target):
        if ".tmp-" in str(source):
            raise OSError("disco lleno")
        return real_rename(source, target)

    monkeypatch.setattr(export.os, "rename", failing_rename)
    with pytest.raises(OSError):
        run(tmp_path, output)

    assert (output / "features.tsv").read_bytes() == before
    assert not list(output.parent.glob(".features.*"))


def test_reloaded_x_is_bit_exact_including_non_terminating_ratios(tmp_path) -> None:
    # 1/6, 2/7 y 7/0.3 no tienen representación decimal corta: el lector debe
    # recuperar exactamente el mismo float64, no uno a un ULP de distancia.
    awkward = [
        conn_row(
            "140.0",
            "R1",
            "192.0.2.4",
            orig_bytes="1",
            resp_bytes="5",
            duration="0.3",
            orig_pkts="2",
            resp_pkts="5",
        ),
        conn_row(
            "141.0",
            "R2",
            "192.0.2.5",
            orig_bytes="2",
            resp_bytes="5",
            duration="0.000007",
            orig_pkts="1",
            resp_pkts="2",
        ),
        conn_row(
            "142.0",
            "R3",
            "192.0.2.6",
            orig_bytes="1",
            resp_bytes="2",
            duration="123.456789",
            orig_pkts="3",
            resp_pkts="7",
        ),
    ]
    processed, _, inventory = make_lab(tmp_path, awkward)
    output = tmp_path / "out"

    assert run(tmp_path, output) == 0
    X, y, groups, _, _ = load_artifact(output)
    X_mem, y_mem, groups_mem = build_dataset(load_inventory(inventory), processed)

    assert 1 / 6 in set(X["bytes_ratio"])
    pd.testing.assert_frame_equal(X, X_mem, check_exact=True)
    pd.testing.assert_series_equal(y, y_mem, check_exact=True, check_names=False)
    pd.testing.assert_series_equal(groups, groups_mem, check_exact=True, check_names=False)
