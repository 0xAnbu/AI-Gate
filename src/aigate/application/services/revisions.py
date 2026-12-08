"""Identidad de revisión y correlación con la revisión efectiva del helper (C05).

Este fichero lo completa el ámbito de reglas/revisiones/simulación, que MUEVE aquí el resto de
la lógica de revisiones (``correlate``, ``CORRELATION_LABELS``…) sin duplicar lo que ya está:
``ref_identity`` vive aquí y solo aquí.
"""

from __future__ import annotations

from typing import Any

from aigate.policy.store import EMPTY, HEAD, PolicyStore, rules_digest

__all__ = ["ref_identity"]


def ref_identity(store: PolicyStore, ref: str) -> dict[str, Any]:
    """What a reference resolves to now; used to detect stale results."""
    if ref == "draft":
        draft = store.draft()
        return {"ref": "draft", "version": draft["version"], "digest": rules_digest(draft["rules"])}
    if ref == EMPTY:
        return {"ref": EMPTY, "digest": None}
    label = store.head() if ref == HEAD else ref
    if label is None:
        return {"ref": EMPTY, "digest": None}
    return {"ref": label, "digest": store.revision(label).digest}
