"""Ventanas retrospectivas de 60 segundos.

Cubre los puntos 19 a 22 de §21, incluida la garantía de que añadir tráfico
futuro no altera las features ya calculadas.
"""

from __future__ import annotations

from aigate.features.windows import retrospective_counts


def rows(*entries: tuple[float, str, int]) -> list[dict]:
    return [
        {"ts": ts, "id.resp_h": destination, "id.resp_p": port} for ts, destination, port in entries
    ]


def test_window_counts_the_current_flow() -> None:
    counts = retrospective_counts(rows((100.0, "192.0.2.1", 443)))

    assert counts == [{"flows_per_60s": 1, "unique_destinations_60s": 1, "unique_ports_60s": 1}]


def test_flows_inside_the_window_are_counted() -> None:
    counts = retrospective_counts(
        rows((100.0, "192.0.2.1", 443), (130.0, "192.0.2.1", 443), (159.0, "192.0.2.2", 80))
    )

    assert [item["flows_per_60s"] for item in counts] == [1, 2, 3]
    assert counts[-1]["unique_destinations_60s"] == 2
    assert counts[-1]["unique_ports_60s"] == 2


def test_flows_outside_the_window_expire() -> None:
    counts = retrospective_counts(rows((100.0, "192.0.2.1", 443), (161.0, "192.0.2.9", 8443)))

    assert counts[0]["flows_per_60s"] == 1
    assert counts[1]["flows_per_60s"] == 1
    assert counts[1]["unique_destinations_60s"] == 1
    assert counts[1]["unique_ports_60s"] == 1


def test_unique_destinations_ignores_repeated_hosts() -> None:
    counts = retrospective_counts(
        rows((100.0, "192.0.2.1", 443), (101.0, "192.0.2.1", 443), (102.0, "192.0.2.1", 443))
    )

    assert counts[-1]["unique_destinations_60s"] == 1
    assert counts[-1]["flows_per_60s"] == 3


def test_unique_ports_ignores_repeated_ports() -> None:
    counts = retrospective_counts(
        rows((100.0, "192.0.2.1", 443), (101.0, "192.0.2.2", 443), (102.0, "192.0.2.3", 80))
    )

    assert counts[-1]["unique_ports_60s"] == 2
    assert counts[-1]["unique_destinations_60s"] == 3


def test_no_future_leakage_when_rows_are_appended() -> None:
    past = rows((100.0, "192.0.2.1", 443), (110.0, "192.0.2.2", 80))
    future = rows((111.0, "192.0.2.3", 8443), (112.0, "192.0.2.4", 53), (900.0, "192.0.2.5", 443))

    before = retrospective_counts(past)
    after = retrospective_counts(past + future)

    assert after[:2] == before


def test_unsorted_input_is_ordered_by_time() -> None:
    counts = retrospective_counts(
        rows((130.0, "192.0.2.1", 443), (100.0, "192.0.2.1", 443), (170.0, "192.0.2.2", 443))
    )

    assert [item["flows_per_60s"] for item in counts] == [1, 2, 2]


def test_missing_timestamp_is_rejected() -> None:
    import pytest

    with pytest.raises(ValueError):
        retrospective_counts([{"id.resp_h": "192.0.2.1", "id.resp_p": 443}])
