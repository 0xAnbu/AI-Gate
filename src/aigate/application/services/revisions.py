"""Identidad de revisión y correlación con la revisión efectiva del helper (C05).

Un resultado (MONITOR, SIMULATE) solo vale mientras la referencia resuelva al mismo contenido;
y lo que declara el helper como efectivo solo se da por reconciliado si coinciden id, digest y
huella del plan del mismo agente.
"""

from __future__ import annotations

from typing import Any, Final

from aigate.enforcement.client import EnforcementClient, EnforcementUnavailable
from aigate.enforcement.nft import PlanError
from aigate.policy.store import EMPTY, HEAD, PolicyStore, StoreError, rules_digest

#: Estado efectivo correlacionado con el almacén (C05).
CORRELATION_LABELS: Final[dict[str, str]] = {
    "none": "Sin revisión de AIGate instalada",
    "reconciled": "Reconciliada con el almacén",
    "external": "Externa: el id no existe en este almacén",
    "mismatch": "Discrepancia: mismo id, digest distinto",
    "plan_mismatch": "No reconciliada: el plan instalado difiere del plan de la revisión",
    "unknown": "Desconocida: sin consulta al helper",
}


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


def correlate(store: PolicyStore, agent: str, response: dict | None) -> dict[str, Any]:
    """Correlate the helper's effective revision with this store (C05).

    No basta el id ``rNNNN``: se exigen digest y huella del plan del mismo agente. Lo que
    no se asocia inequívocamente se muestra como externo, discrepante o no reconciliado.
    """
    if not response or "current" not in response:
        return {"state": "unknown", "label": CORRELATION_LABELS["unknown"]}
    current = response["current"]
    effective = current.get("effective")
    base = {
        "epoch": current["token"]["epoch"],
        "generation": current["generation"],
        "binding": (current.get("binding") or {}).get("netns_id"),
        "namespace": (response.get("namespace") or {}).get("scope_id"),
        "agent": agent,
        "effective": effective,
    }
    if effective is None:
        return base | {"state": "none", "label": CORRELATION_LABELS["none"]}
    revision_id = effective["revision"]
    try:
        revision = store.revision(revision_id)
    except StoreError:
        return base | {"state": "external", "label": CORRELATION_LABELS["external"]}
    if revision.digest != effective["digest"]:
        return base | {
            "state": "mismatch",
            "label": CORRELATION_LABELS["mismatch"],
            "store_digest": revision.digest,
        }
    try:
        plan = EnforcementClient(store, agent, _NoTransport()).revision_payload(revision_id)
    except (PlanError, StoreError) as error:
        return base | {"state": "plan_mismatch", "label": f"{error}"}
    if plan["plan_digest"] != effective["plan"]:
        return base | {
            "state": "plan_mismatch",
            "label": CORRELATION_LABELS["plan_mismatch"],
            "store_plan": plan["plan_digest"],
        }
    return base | {"state": "reconciled", "label": CORRELATION_LABELS["reconciled"]}


class _NoTransport:
    def call(self, request: dict[str, Any]) -> dict[str, Any]:  # pragma: no cover - defensivo
        raise EnforcementUnavailable("helper_missing", "cálculo local del plan sin helper")
