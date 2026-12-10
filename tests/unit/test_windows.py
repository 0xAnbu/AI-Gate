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


def test_output_follows_input_order_not_time_order() -> None:
    # Contrato del artefacto de features: el elemento i corresponde a la fila i de entrada.
    counts = retrospective_counts(
        rows((130.0, "192.0.2.1", 443), (100.0, "192.0.2.1", 443), (170.0, "192.0.2.2", 443))
    )

    assert [item["flows_per_60s"] for item in counts] == [2, 1, 2]


def test_result_does_not_depend_on_input_permutation() -> None:
    entries = [
        (100.0, "192.0.2.1", 443),
        (130.0, "192.0.2.2", 80),
        (130.0, "192.0.2.3", 53),
        (170.0, "192.0.2.4", 443),
        (300.0, "192.0.2.1", 443),
    ]
    reference = dict(zip(entries, retrospective_counts(rows(*entries)), strict=True))
    shuffled = [entries[i] for i in (4, 2, 0, 3, 1)]

    got = dict(zip(shuffled, retrospective_counts(rows(*shuffled)), strict=True))

    assert got == reference


def test_exact_lower_bound_is_inside_and_one_microsecond_before_is_out() -> None:
    counts = retrospective_counts(
        rows(
            (1764583200.000000, "192.0.2.1", 443),
            (1764583200.000001, "192.0.2.2", 80),
            (1764583260.000001, "192.0.2.3", 53),
        )
    )

    # t = ...260.000001 → límite ...200.000001: entra el segundo, no el primero.
    assert counts[2] == {"flows_per_60s": 2, "unique_destinations_60s": 2, "unique_ports_60s": 2}


def test_exact_sixty_seconds_is_inside_the_window() -> None:
    counts = retrospective_counts(rows((100.0, "192.0.2.1", 443), (160.0, "192.0.2.2", 80)))

    assert counts[1]["flows_per_60s"] == 2


def test_simultaneous_flows_count_each_other() -> None:
    counts = retrospective_counts(
        rows((100.0, "192.0.2.1", 443), (100.0, "192.0.2.2", 80), (100.0, "192.0.2.2", 80))
    )

    assert counts == [{"flows_per_60s": 3, "unique_destinations_60s": 2, "unique_ports_60s": 2}] * 3


def test_strictly_later_traffic_never_changes_earlier_rows() -> None:
    past = rows((130.0, "192.0.2.1", 443), (100.0, "192.0.2.2", 80))
    future = rows((130.000001, "192.0.2.3", 8443), (160.0, "192.0.2.4", 53))

    assert retrospective_counts(past + future)[:2] == retrospective_counts(past)


def test_non_finite_timestamp_is_rejected() -> None:
    import pytest

    with pytest.raises(ValueError):
        retrospective_counts(rows((float("nan"), "192.0.2.1", 443)))


def test_missing_timestamp_is_rejected() -> None:
    import pytest

    with pytest.raises(ValueError):
        retrospective_counts([{"id.resp_h": "192.0.2.1", "id.resp_p": 443}])
