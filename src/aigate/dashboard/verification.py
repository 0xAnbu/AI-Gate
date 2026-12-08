"""Adaptador de compatibilidad hacia :mod:`aigate.application.services.verification` (#28).

No hay lógica aquí: la verificación de conectividad vive en la capa de aplicación y este
módulo solo re-exporta. Las sustituciones sobre ``verification.probe_round`` que hacen los
guiones del laboratorio se reenvían al módulo dueño (:mod:`aigate.dashboard._compat`).
"""

from __future__ import annotations

from aigate.application.services import verification as _owner
from aigate.application.services.verification import (
    FIXTURE_NOTE,
    PORTS,
    baseline_for,
    ensure_servers,
    expectations,
    is_current,
    probe_round,
    run,
    servers_ready,
    stop_servers,
    verdicts,
)

from ._compat import install_forwarding

__all__ = [
    "FIXTURE_NOTE",
    "PORTS",
    "baseline_for",
    "ensure_servers",
    "expectations",
    "is_current",
    "probe_round",
    "run",
    "servers_ready",
    "stop_servers",
    "verdicts",
]

install_forwarding(__name__, (_owner,))
