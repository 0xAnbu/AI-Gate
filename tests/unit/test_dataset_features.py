"""Contrato de features, anti-leakage y dataset.

Cubre los puntos 15 a 18 y 23 a 29 de §21 y la aserción central de §22.
"""

from __future__ import annotations

import pandas as pd
import pytest

from aigate.features import schema as feature_schema
from aigate.features.dataset import (
    DatasetError,
    assert_feature_contract,
    build_dataset,
    load_inventory,
    log_indicators,
    session_observations,
    to_target,
)
from tests.unit.synthetic import conn_row, make_session, ssl_row, write_inventory


def sessions() -> list[dict[str, str]]:
    return [
        {"session_id": "agent-1", "label": "AGENT_ASSOCIATED_SESSION", "conn": "3"},
        {"session_id": "control-1", "label": "BACKGROUND_NOISE", "conn": "1"},
    ]


def build_processed(root, **overrides) -> None:
    make_session(
        root,
        "agent-1",
        [
            conn_row(
                "100.0",
                "C1",
                "93.184.216.34",
                duration="2.0",
                orig_bytes="500",
                resp_bytes="500",
                orig_pkts="4",
                resp_pkts="6",
            ),
            conn_row(
                "110.0",
                "C2",
                "10.203.1.1",
                duration="1.0",
                orig_bytes="10",
                resp_bytes="0",
                orig_pkts="1",
                resp_pkts="0",
            ),
            conn_row(
                "180.0",
                "C3",
                "203.0.113.9",
                duration="-",
                orig_bytes="0",
                resp_bytes="0",
                orig_pkts="0",
                resp_pkts="0",
            ),
        ],
        ssl_rows=[ssl_row("100.0", "C1", "api.anthropic.com")],
    )
    make_session(
        root,
        "control-1",
        [conn_row("100.0", "D1", "1.1.1.1", resp_port="53", duration="0.5")],
        **overrides,
    )


def test_ratios_are_bounded_and_explicit() -> None:
    root = PathRoots.create()
    build_processed(root)
    observations = session_observations(sessions()[0], root)
    first = observations[0]

    assert first["bytes_ratio"] == pytest.approx(0.5)
    assert first["packets_ratio"] == pytest.approx(0.4)
    assert first["packets_per_second"] == pytest.approx(5.0)


def test_zero_duration_yields_zero_packets_per_second() -> None:
    root = PathRoots.create()
    build_processed(root)
    observations = session_observations(sessions()[0], root)
    last = observations[-1]

    assert last["duration"] == 0.0
    assert last["packets_per_second"] == 0.0
    assert last["bytes_ratio"] == 0.0
    assert last["packets_ratio"] == 0.0


def test_x_columns_are_exactly_model_features() -> None:
    root = PathRoots.create()
    build_processed(root)
    write_inventory(root / "inventory.tsv", sessions())

    X, _, _ = build_dataset(load_inventory(root / "inventory.tsv"), root)

    assert tuple(X.columns) == feature_schema.MODEL_FEATURES
    assert_feature_contract(X.columns)


def test_x_contains_no_forbidden_field() -> None:
    root = PathRoots.create()
    build_processed(root)
    write_inventory(root / "inventory.tsv", sessions())

    X, _, _ = build_dataset(load_inventory(root / "inventory.tsv"), root)

    assert set(X.columns).isdisjoint(feature_schema.FORBIDDEN_MODEL_FIELDS)
    for forbidden in ("id.resp_h", "id.resp_p", "server_name", "domain", "session_id"):
        assert forbidden not in X.columns


def test_extra_columns_in_logs_do_not_enter_x() -> None:
    root = PathRoots.create()
    build_processed(root)
    write_inventory(root / "inventory.tsv", sessions())
    before = build_dataset(load_inventory(root / "inventory.tsv"), root)[0]

    # Un campo nuevo en el log no puede colarse en X: la selección es por allowlist.
    for log in ("conn.log", "ssl.log"):
        path = root / "agent-1" / "zeek" / log
        lines = path.read_text(encoding="utf-8").splitlines()
        header = next(index for index, line in enumerate(lines) if line.startswith("#fields"))
        lines[header] = lines[header] + "\tnew_field"
        types = next(index for index, line in enumerate(lines) if line.startswith("#types"))
        lines[types] = lines[types] + "\tstring"
        for index, line in enumerate(lines):
            if not line.startswith("#") and line.strip():
                lines[index] = line + "\tvalue"
        path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    after = build_dataset(load_inventory(root / "inventory.tsv"), root)[0]

    assert tuple(after.columns) == tuple(before.columns) == feature_schema.MODEL_FEATURES


def test_session_id_lives_only_in_groups() -> None:
    root = PathRoots.create()
    build_processed(root)
    write_inventory(root / "inventory.tsv", sessions())

    X, _, groups = build_dataset(load_inventory(root / "inventory.tsv"), root)

    assert "session_id" not in X.columns
    assert set(groups) == {"agent-1", "control-1"}


def test_groups_and_y_align_with_x() -> None:
    root = PathRoots.create()
    build_processed(root)
    write_inventory(root / "inventory.tsv", sessions())

    X, y, groups = build_dataset(load_inventory(root / "inventory.tsv"), root)

    assert len(X) == len(y) == len(groups) == 4
    assert groups.iloc[0] == "agent-1"
    assert list(y)[:3] == [1, 1, 1]
    assert list(y)[3] == 0


def test_target_mapping_is_explicit_and_keeps_labels() -> None:
    assert to_target("AGENT_ASSOCIATED_SESSION") == 1
    for label in (
        "NON_AGENT_REFERENCE_SESSION",
        "AUTOMATION_NON_AI",
        "HUMAN_REFERENCE",
        "BACKGROUND_NOISE",
        "CLIENT_RUNTIME_IDLE",
    ):
        assert to_target(label) == 0
    with pytest.raises(DatasetError):
        to_target("UNKNOWN_THING")


def test_log_indicators_are_not_model_features() -> None:
    root = PathRoots.create()
    build_processed(root)

    indicators = log_indicators("agent-1", root)

    assert indicators == {"has_dns": 0, "has_http": 0, "has_ssl": 1}
    assert set(indicators).isdisjoint(feature_schema.MODEL_FEATURES)


def test_feature_contract_rejects_wrong_order_or_extra_column() -> None:
    with pytest.raises(DatasetError):
        assert_feature_contract(tuple(reversed(feature_schema.MODEL_FEATURES)))
    with pytest.raises(DatasetError):
        assert_feature_contract(feature_schema.MODEL_FEATURES + ("id.resp_h",))


def test_forbidden_and_model_lists_do_not_intersect() -> None:
    assert set(feature_schema.MODEL_FEATURES).isdisjoint(feature_schema.FORBIDDEN_MODEL_FIELDS)
    assert {"model_provider", "model_name", "flow_provenance_counts"} <= set(
        feature_schema.FORBIDDEN_MODEL_FIELDS
    )


def test_dtypes_match_the_contract() -> None:
    root = PathRoots.create()
    build_processed(root)
    write_inventory(root / "inventory.tsv", sessions())

    X, _, _ = build_dataset(load_inventory(root / "inventory.tsv"), root)

    assert {name: str(dtype) for name, dtype in X.dtypes.items()} == {
        name: feature_schema.DTYPES[name] for name in feature_schema.MODEL_FEATURES
    }


def test_observation_frame_is_float_and_int_only() -> None:
    root = PathRoots.create()
    build_processed(root)

    observations = session_observations(sessions()[0], root)

    frame = pd.DataFrame.from_records(observations)
    numeric = frame[list(feature_schema.MODEL_FEATURES)]
    assert all(pd.api.types.is_numeric_dtype(dtype) for dtype in numeric.dtypes)


class PathRoots:
    """Helper that creates an isolated processed root per test."""

    @staticmethod
    def create():
        import tempfile
        from pathlib import Path

        return Path(tempfile.mkdtemp(prefix="aigate-features-"))


def test_unchanged_x_when_only_identifiers_and_auxiliary_labels_change(tmp_path) -> None:
    flows = [
        ("170.0", "C1", "192.0.2.3", "8443", "7.0"),
        ("100.0", "C2", "192.0.2.1", "443", "1.0"),
        ("130.0", "C3", "192.0.2.1", "80", "-"),
    ]
    make_session(
        tmp_path / "a", "s-a", [conn_row(t, u, h, p, duration=d) for t, u, h, p, d in flows]
    )
    # Mismo tiempo relativo y mismas equivalencias de destino/puerto; todo lo demás cambia.
    hosts = {"192.0.2.3": "198.51.100.7", "192.0.2.1": "198.51.100.8"}
    ports = {"8443": "9000", "443": "8443", "80": "53"}
    renamed = [
        conn_row(
            str(float(t) + 5000.0),
            "X" + u,
            hosts[h],
            ports[p],
            src="10.9.9.9",
            src_port="4",
            duration=d,
        )
        for t, u, h, p, d in flows
    ]
    make_session(tmp_path / "b", "otra", renamed)

    X_a, y_a, _ = build_dataset(
        [{"session_id": "s-a", "label": "AGENT_ASSOCIATED_SESSION", "route": "opencode_go"}],
        tmp_path / "a",
    )
    X_b, y_b, _ = build_dataset(
        [{"session_id": "otra", "label": "AGENT_ASSOCIATED_SESSION", "provider": "x"}],
        tmp_path / "b",
    )

    pd.testing.assert_frame_equal(X_a, X_b)
    assert list(y_a) == list(y_b)


def test_sessions_with_overlapping_times_do_not_share_windows(tmp_path) -> None:
    make_session(
        tmp_path, "s1", [conn_row("100.0", "A", "192.0.2.1"), conn_row("110.0", "B", "192.0.2.2")]
    )
    make_session(tmp_path, "s2", [conn_row("105.0", "C", "192.0.2.3", "80")])
    inventory = [
        {"session_id": "s1", "label": "AGENT_ASSOCIATED_SESSION"},
        {"session_id": "s2", "label": "HUMAN_REFERENCE"},
    ]

    X, y, groups = build_dataset(inventory, tmp_path)

    assert list(X["flows_per_60s"]) == [1, 2, 1]
    assert list(X["unique_destinations_60s"]) == [1, 2, 1]
    assert list(y) == [1, 1, 0]
    assert list(groups) == ["s1", "s1", "s2"]


def test_missing_or_empty_conn_log_invalidates_the_session(tmp_path) -> None:
    session = {"session_id": "gone", "label": "AGENT_ASSOCIATED_SESSION"}
    with pytest.raises(DatasetError, match="falta conn.log"):
        session_observations(session, tmp_path)

    make_session(tmp_path, "gone", [])
    with pytest.raises(DatasetError, match="sin filas"):
        session_observations(session, tmp_path)


def test_conn_log_without_a_required_field_is_rejected(tmp_path) -> None:
    from tests.unit.synthetic import CONN_FIELDS, CONN_TYPES, write_log

    keep = [i for i, name in enumerate(CONN_FIELDS) if name != "resp_pkts"]
    write_log(
        tmp_path / "s" / "zeek" / "conn.log",
        [CONN_FIELDS[i] for i in keep],
        [CONN_TYPES[i] for i in keep],
        [[conn_row("1.0", "C", "192.0.2.1")[i] for i in keep]],
    )

    with pytest.raises(DatasetError, match="resp_pkts"):
        session_observations({"session_id": "s", "label": "AGENT_ASSOCIATED_SESSION"}, tmp_path)


def test_unset_is_recorded_before_becoming_zero(tmp_path) -> None:
    make_session(tmp_path, "s", [conn_row("1.0", "C", "192.0.2.1", duration="-", resp_bytes="-")])

    (observation,) = session_observations({"session_id": "s", "label": "HUMAN_REFERENCE"}, tmp_path)

    assert observation["duration"] == 0.0 and observation["resp_bytes"] == 0
    assert observation["unset_raw"] == "duration;resp_bytes"
