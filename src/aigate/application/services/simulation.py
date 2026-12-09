"""SIMULATE del borrador frente a una base, e identidad de la simulación.

El resultado lleva su ``key`` (fuente, base, candidato, modelo): si cualquiera de esas
identidades cambia, el resultado deja de describir el estado actual y la vista lo marca como
obsoleto en vez de presentarlo como vigente.
"""

from __future__ import annotations

from aigate.policy import api
from aigate.policy.store import PolicyStore

from .operations import now_iso
from .revisions import ref_identity
from .sources import LoadedSource


def simulation_key(store: PolicyStore, base: str, loaded: LoadedSource | None, model) -> dict:
    return {
        "source": loaded.fingerprint if loaded else None,
        "base": ref_identity(store, base),
        "candidate": ref_identity(store, "draft"),
        "model": str(model) if model else None,
    }


def simulate(store: PolicyStore, base: str, loaded: LoadedSource | None, model) -> dict:
    """SIMULATE del borrador frente a ``base`` (mismo código que la CLI) + plan del borrador.

    Sin fuente de datos se devuelve solo el plan: una revisión puede tener plan válido sin
    datos para estimar impacto empírico.
    """
    return {
        "key": simulation_key(store, base, loaded, model),
        "at": now_iso(),
        "impact": api.run_simulate(store, base, "draft", loaded.events, model) if loaded else None,
        "plan": api.run_plan(store, "draft"),
        "validation": api.run_validate(store, "draft"),
    }


def stale_reasons(result: dict, current_key: dict) -> list[str]:
    names = {
        "source": "la fuente de datos",
        "base": "la revisión base",
        "candidate": "el borrador",
        "model": "la configuración ML",
    }
    return [names[k] for k in names if result["key"].get(k) != current_key.get(k)]
