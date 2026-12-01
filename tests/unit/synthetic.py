"""Artefactos Zeek sintéticos para tests.

Ningún PCAP privado se lee ni se publica: las filas se construyen aquí y los
valores se escriben tal cual, para que el parser se pruebe contra su contrato y
no contra el contenido del dataset.
"""

from __future__ import annotations

import csv
from collections.abc import Iterable, Sequence
from pathlib import Path

CONN_FIELDS = (
    "ts",
    "uid",
    "id.orig_h",
    "id.resp_h",
    "id.orig_p",
    "id.resp_p",
    "duration",
    "orig_bytes",
    "resp_bytes",
    "orig_pkts",
    "resp_pkts",
)
CONN_TYPES = (
    "time",
    "string",
    "addr",
    "addr",
    "port",
    "port",
    "interval",
    "count",
    "count",
    "count",
    "count",
)

SSL_FIELDS = ("ts", "uid", "server_name")
SSL_TYPES = ("time", "string", "string")


def write_log(
    path: str | Path,
    fields: Sequence[str],
    types: Sequence[str],
    rows: Iterable[Sequence[str]],
) -> Path:
    """Write a Zeek TSV log with a real header."""
    destination = Path(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    tab = "\t"
    lines = [
        "#separator \\x09",
        "#set_separator" + tab + ",",
        "#empty_field" + tab + "(empty)",
        "#unset_field" + tab + "-",
        "#path" + tab + destination.name.split(".")[0],
        "#fields" + tab + tab.join(fields),
        "#types" + tab + tab.join(types),
    ]
    for row in rows:
        lines.append("\t".join(str(value) for value in row))
    destination.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return destination


def conn_row(
    ts: str,
    uid: str,
    resp_host: str,
    resp_port: str = "443",
    *,
    src: str = "10.203.1.2",
    src_port: str = "51000",
    duration: str = "1.0",
    orig_bytes: str = "100",
    resp_bytes: str = "200",
    orig_pkts: str = "2",
    resp_pkts: str = "3",
) -> tuple[str, ...]:
    """Build one ``conn.log`` row in the canonical field order."""
    return (
        ts,
        uid,
        src,
        resp_host,
        src_port,
        resp_port,
        duration,
        orig_bytes,
        resp_bytes,
        orig_pkts,
        resp_pkts,
    )


def ssl_row(ts: str, uid: str, server_name: str) -> tuple[str, ...]:
    """Build one ``ssl.log`` row in the canonical field order."""
    return (ts, uid, server_name)


def make_session(
    processed_root: str | Path,
    session_id: str,
    conn_rows: Iterable[Sequence[str]],
    ssl_rows: Iterable[Sequence[str]] | None = None,
) -> Path:
    """Create ``<processed_root>/<session_id>/zeek`` with synthetic logs."""
    logdir = Path(processed_root) / session_id / "zeek"
    write_log(logdir / "conn.log", CONN_FIELDS, CONN_TYPES, conn_rows)
    if ssl_rows is not None:
        write_log(logdir / "ssl.log", SSL_FIELDS, SSL_TYPES, ssl_rows)
    return logdir


def write_inventory(path: str | Path, sessions: Iterable[dict[str, str]]) -> Path:
    """Write an inventory TSV with the canonical columns."""
    destination = Path(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    columns = ("session_id", "label", "provider", "scenario", "route", "conn", "dns", "tls", "http")
    with destination.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=columns, delimiter="\t")
        writer.writeheader()
        for session in sessions:
            writer.writerow({column: session.get(column, "") for column in columns})
    return destination
