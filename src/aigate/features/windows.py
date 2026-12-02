"""Ventanas temporales retrospectivas.

Toda ventana mira solo ``[t - 60 s, t]``: el flujo actual y los anteriores.
Un evento posterior nunca cambia la feature de un flujo ya calculado, que es lo
que impide filtrar información del futuro al entrenamiento.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable
from typing import Any

WINDOW_SECONDS = 60


def _sorted_rows(rows: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    ordered = list(rows)
    for row in ordered:
        if row.get("ts") is None:
            raise ValueError("conn.log sin 'ts': no se pueden construir ventanas")
    return sorted(ordered, key=lambda row: row["ts"])


def retrospective_counts(
    rows: Iterable[dict[str, Any]],
    window_seconds: int = WINDOW_SECONDS,
) -> list[dict[str, int | float]]:
    """Return ``flows_per_60s``, ``unique_destinations_60s``, ``unique_ports_60s``.

    El resultado conserva el orden temporal de entrada; cada elemento
    corresponde al flujo de la misma posición en la lista ordenada.
    """
    ordered = _sorted_rows(rows)
    destinations: Counter[str] = Counter()
    ports: Counter[int] = Counter()
    output: list[dict[str, int | float]] = []
    left = 0

    for index, row in enumerate(ordered):
        destination = row.get("id.resp_h")
        port = row.get("id.resp_p")
        if destination is not None:
            destinations[destination] += 1
        if port is not None:
            ports[port] += 1

        lower_bound = row["ts"] - window_seconds
        while ordered[left]["ts"] < lower_bound:
            expired = ordered[left]
            if expired.get("id.resp_h") is not None:
                destinations[expired["id.resp_h"]] -= 1
                if destinations[expired["id.resp_h"]] <= 0:
                    del destinations[expired["id.resp_h"]]
            if expired.get("id.resp_p") is not None:
                ports[expired["id.resp_p"]] -= 1
                if ports[expired["id.resp_p"]] <= 0:
                    del ports[expired["id.resp_p"]]
            left += 1

        output.append(
            {
                "flows_per_60s": index - left + 1,
                "unique_destinations_60s": len(destinations),
                "unique_ports_60s": len(ports),
            }
        )
    return output
