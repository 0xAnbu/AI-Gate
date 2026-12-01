"""Parser de logs Zeek.

Cubre los puntos 10 a 14 de §21: lectura de logs, ``#fields``, ``#types``,
``unset`` y ``empty``.
"""

from __future__ import annotations

import pytest

from aigate.features.zeek import kind, parse_log, read_log_or_empty
from tests.unit.synthetic import CONN_FIELDS, CONN_TYPES, conn_row, write_log


def test_parses_declared_fields_and_types(tmp_path) -> None:
    log = write_log(
        tmp_path / "conn.log",
        CONN_FIELDS,
        CONN_TYPES,
        [conn_row("1700000000.000000", "C1", "93.184.216.34", duration="2.5")],
    )

    parsed = parse_log(log)

    assert parsed.fields == CONN_FIELDS
    assert parsed.types == CONN_TYPES
    assert len(parsed) == 1


def test_values_are_typed(tmp_path) -> None:
    log = write_log(
        tmp_path / "conn.log",
        CONN_FIELDS,
        CONN_TYPES,
        [conn_row("1700000000.000000", "C1", "93.184.216.34", duration="2.5")],
    )

    row = parse_log(log).rows[0]

    assert isinstance(row["ts"], float)
    assert isinstance(row["duration"], float)
    assert isinstance(row["id.resp_p"], int)
    assert isinstance(row["orig_pkts"], int)
    assert row["id.resp_h"] == "93.184.216.34"


def test_unset_becomes_none(tmp_path) -> None:
    log = write_log(
        tmp_path / "conn.log",
        CONN_FIELDS,
        CONN_TYPES,
        [conn_row("1700000000.000000", "C1", "93.184.216.34", duration="-", resp_bytes="-")],
    )

    row = parse_log(log).rows[0]

    assert row["duration"] is None
    assert row["resp_bytes"] is None


def test_empty_string_field_becomes_empty_string(tmp_path) -> None:
    log = write_log(
        tmp_path / "conn.log",
        CONN_FIELDS,
        CONN_TYPES,
        [conn_row("1700000000.000000", "(empty)", "93.184.216.34")],
    )

    row = parse_log(log).rows[0]

    assert row["uid"] == ""


def test_set_types_use_the_declared_separator(tmp_path) -> None:
    log = write_log(
        tmp_path / "conn.log",
        ("ts", "tunnel_parents"),
        ("time", "set[string]"),
        [("1700000000.000000", "a,b"), ("1700000001.000000", "(empty)")],
    )

    rows = parse_log(log).rows

    assert rows[0]["tunnel_parents"] == ("a", "b")
    assert rows[1]["tunnel_parents"] == ()


def test_missing_log_is_empty_not_an_error(tmp_path) -> None:
    parsed = read_log_or_empty(tmp_path, "http.log")

    assert parsed.rows == ()
    assert parsed.fields == ()


def test_row_with_wrong_column_count_raises(tmp_path) -> None:
    log = write_log(
        tmp_path / "conn.log",
        CONN_FIELDS,
        CONN_TYPES,
        [("1700000000.000000", "C1")],
    )

    with pytest.raises(ValueError):
        parse_log(log)


def test_kind_strips_set_types() -> None:
    assert kind("set[string]") == "set"
    assert kind("interval") == "interval"
