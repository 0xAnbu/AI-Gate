"""Ventanas temporales retrospectivas.

Toda ventana mira solo el intervalo cerrado ``[t - 60 s, t]`` de la misma
sesión: el flujo actual, los anteriores y los que empezaron exactamente en el
mismo instante. Un flujo estrictamente posterior nunca cambia la feature de uno
ya calculado, que es lo que impide filtrar información del futuro.

Contrato de orden (corrección del artefacto de features): el elemento ``i`` de la salida
corresponde a la fila ``i`` de la entrada, sea cual sea el orden físico del log. Zeek escribe
``conn.log`` al cerrar cada flujo, así que el orden de archivo no es el de
``ts``; antes de ese artefacto la salida venía ordenada por ``ts`` y el consumidor la
emparejaba con el orden de archivo, asignando ventanas de otro flujo.

Los flujos con el mismo ``ts`` se cuentan mutuamente: con intervalo cerrado
todos están en ``t``. El resultado no depende del orden de entrada.

Los tiempos se comparan en microsegundos enteros (la resolución de Zeek) para
que el límite exacto ``t - 60`` no dependa del redondeo en coma flotante.
"""

from __future__ import annotations

import math
from collections import Counter
from collections.abc import Sequence
from typing import Any

WINDOW_SECONDS = 60
_MICROS = 1_000_000


def _micros(row: dict[str, Any]) -> int:
    ts = row.get("ts")
    if ts is None:
        raise ValueError("conn.log sin 'ts': no se pueden construir ventanas")
    if not math.isfinite(ts):
        raise ValueError(f"conn.log con 'ts' no finito: {ts!r}")
    return round(ts * _MICROS)


def retrospective_counts(
    rows: Sequence[dict[str, Any]],
    window_seconds: int = WINDOW_SECONDS,
) -> list[dict[str, int]]:
    """Return ``flows_per_60s``, ``unique_destinations_60s``, ``unique_ports_60s``.

    El elemento ``i`` corresponde a ``rows[i]`` (orden de entrada). Cada recuento
    incluye todos los flujos de ``rows`` con ``ts`` en ``[t - window, t]``.
    Los destinos y puertos son ``id.resp_h`` e ``id.resp_p``; un valor ausente no
    suma a la cardinalidad, pero el flujo sí suma a ``flows_per_60s``.
    """
    if window_seconds <= 0:
        raise ValueError(f"window_seconds debe ser positivo: {window_seconds}")
    times = [_micros(row) for row in rows]
    order = sorted(range(len(rows)), key=lambda index: (times[index], index))
    window = window_seconds * _MICROS

    destinations: Counter[Any] = Counter()
    ports: Counter[Any] = Counter()
    output: list[dict[str, int] | None] = [None] * len(rows)
    left = right = 0

    def update(index: int, delta: int) -> None:
        for counter, key in ((destinations, "id.resp_h"), (ports, "id.resp_p")):
            value = rows[index].get(key)
            if value is None:
                continue
            counter[value] += delta
            if counter[value] <= 0:
                del counter[value]

    while right < len(order):
        current = times[order[right]]
        group_start = right
        # Entran todos los flujos con el mismo instante: intervalo cerrado.
        while right < len(order) and times[order[right]] == current:
            update(order[right], +1)
            right += 1
        # Salen los que quedan antes de t - window (el límite exacto se queda).
        while times[order[left]] < current - window:
            update(order[left], -1)
            left += 1
        counts = {
            "flows_per_60s": right - left,
            "unique_destinations_60s": len(destinations),
            "unique_ports_60s": len(ports),
        }
        for position in range(group_start, right):
            output[order[position]] = dict(counts)

    return [item for item in output if item is not None]
