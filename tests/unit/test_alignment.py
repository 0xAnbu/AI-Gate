"""Regresión del artefacto de features: cada fila de X recibe las ventanas de su propio flujo.

Contraejemplo del prompt del artefacto de features: en orden de archivo (ts, duración) = (170, 7),
(100, 1), (130, 3). Con la referencia 10da878 las parejas (duración,
flows_per_60s) salían (7, 1), (1, 2), (3, 2): filas correctas, ventanas de otro
flujo. Se comprueba desde el TSV de Zeek y por identidad de flujo (uid).
"""

from __future__ import annotations

from aigate.features.dataset import build_dataset, session_observations
from tests.unit.synthetic import conn_row, make_session, write_inventory

SESSION = {"session_id": "s-unsorted", "label": "AGENT_ASSOCIATED_SESSION", "conn": "3"}


def unsorted_session(root) -> None:
    make_session(
        root,
        "s-unsorted",
        [
            conn_row("170.0", "C170", "192.0.2.3", "8443", duration="7.0"),
            conn_row("100.0", "C100", "192.0.2.1", "443", duration="1.0"),
            conn_row("130.0", "C130", "192.0.2.2", "80", duration="3.0"),
        ],
    )


EXPECTED_BY_UID = {
    # uid: (duration, flows_per_60s, unique_destinations_60s, unique_ports_60s)
    "C100": (1.0, 1, 1, 1),
    "C130": (3.0, 2, 2, 2),
    "C170": (7.0, 2, 2, 2),
}


def test_windows_follow_their_flow_from_the_zeek_tsv(tmp_path) -> None:
    unsorted_session(tmp_path)

    observations = session_observations(SESSION, tmp_path)

    got = {
        obs["uid"]: (
            obs["duration"],
            obs["flows_per_60s"],
            obs["unique_destinations_60s"],
            obs["unique_ports_60s"],
        )
        for obs in observations
    }
    assert got == EXPECTED_BY_UID


def test_x_rows_keep_conn_log_order_with_their_own_windows(tmp_path) -> None:
    unsorted_session(tmp_path)
    write_inventory(tmp_path / "inventory.tsv", [SESSION])

    X, _, groups = build_dataset([SESSION], tmp_path)

    pairs = list(zip(X["duration"], X["flows_per_60s"], strict=True))
    assert pairs == [(7.0, 2), (1.0, 1), (3.0, 2)]
    assert list(groups) == ["s-unsorted"] * 3
