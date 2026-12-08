"""Registro persistente de confirmaciones y operaciones de red (E8, C03/C04).

Este fichero lo completa el ámbito de operaciones/ejecución/verificación, que MUEVE aquí el
resto de ``aigate.dashboard.operations`` (``Journal``, ``outcome_of``…) sin duplicar lo que ya
está: ``now_iso`` vive aquí y solo aquí.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from datetime import UTC, datetime

__all__ = ["now_iso"]


def now_iso(clock: Callable[[], float] = time.time) -> str:
    return datetime.fromtimestamp(clock(), UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
