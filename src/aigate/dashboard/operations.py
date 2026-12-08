"""Adaptador de compatibilidad hacia :mod:`aigate.application.services.operations` (#28).

No hay lógica aquí: el journal vive en la capa de aplicación y este módulo solo re-exporta.
"""

from __future__ import annotations

from aigate.application.services import operations as _owner
from aigate.application.services.operations import (
    CONFIRMATION_TTL,
    JOURNAL_FORMAT,
    KIND_LABELS,
    KINDS,
    OUTCOME_LABELS,
    RESOLVED,
    UNRESOLVED,
    ConfirmationError,
    Journal,
    OperationInFlight,
    describe_operation,
    now_iso,
    outcome_of,
)

from ._compat import install_forwarding

__all__ = [
    "CONFIRMATION_TTL",
    "JOURNAL_FORMAT",
    "KIND_LABELS",
    "KINDS",
    "OUTCOME_LABELS",
    "RESOLVED",
    "UNRESOLVED",
    "ConfirmationError",
    "Journal",
    "OperationInFlight",
    "describe_operation",
    "now_iso",
    "outcome_of",
]

install_forwarding(__name__, (_owner,))
