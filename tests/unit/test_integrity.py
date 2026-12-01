"""Integridad de los logs Zeek aceptados.

Cubre los puntos 30 y 31 de §21: hash correcto y detección de manipulación.
"""

from __future__ import annotations

import pytest

from aigate.capture.integrity import (
    IntegrityError,
    hash_file,
    hash_logs,
    verify_logs,
)
from tests.unit.synthetic import CONN_FIELDS, CONN_TYPES, conn_row, write_log


def make_logdir(tmp_path):
    logdir = tmp_path / "zeek"
    write_log(
        logdir / "conn.log",
        CONN_FIELDS,
        CONN_TYPES,
        [conn_row("1700000000.000000", "C1", "93.184.216.34")],
    )
    write_log(
        logdir / "ssl.log",
        ("ts", "uid", "server_name"),
        ("time", "string", "string"),
        [("1.0", "C1", "example")],
    )
    return logdir


def test_hash_logs_covers_present_logs(tmp_path) -> None:
    logdir = make_logdir(tmp_path)

    digests = hash_logs(logdir)

    assert set(digests) == {"conn.log", "ssl.log"}
    assert all(len(digest) == 64 for digest in digests.values())
    assert digests["conn.log"] == hash_file(logdir / "conn.log")


def test_verify_accepts_untouched_logs(tmp_path) -> None:
    logdir = make_logdir(tmp_path)
    verify_logs(logdir, hash_logs(logdir))


def test_tampering_is_detected(tmp_path) -> None:
    logdir = make_logdir(tmp_path)
    expected = hash_logs(logdir)

    target = logdir / "conn.log"
    payload = bytearray(target.read_bytes())
    payload[len(payload) // 2] ^= 0x01
    target.write_bytes(bytes(payload))

    with pytest.raises(IntegrityError, match="Log manipulado"):
        verify_logs(logdir, expected)


def test_missing_log_set_is_detected(tmp_path) -> None:
    logdir = make_logdir(tmp_path)
    expected = hash_logs(logdir)
    (logdir / "ssl.log").unlink()

    with pytest.raises(IntegrityError, match="Conjunto de logs distinto"):
        verify_logs(logdir, expected)


def test_missing_directory_raises(tmp_path) -> None:
    with pytest.raises(IntegrityError):
        hash_logs(tmp_path / "does-not-exist")


def test_directory_without_logs_raises(tmp_path) -> None:
    empty = tmp_path / "empty"
    empty.mkdir()
    with pytest.raises(IntegrityError):
        hash_logs(empty)
