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


def simulate(
    store: PolicyStore, base: str, loaded: LoadedSource | None, model, *, informative_model=None
) -> dict:
    """SIMULATE del borrador frente a ``base`` (mismo código que la CLI) + plan del borrador.

    Sin fuente de datos se devuelve solo el plan: una revisión puede tener plan válido sin
    datos para estimar impacto empírico. La probabilidad informativa se adjunta por evento con el
    mismo cálculo que en Tráfico, así que un flujo obtiene la misma puntuación en las dos vistas;
    el impacto (qué cambia y por qué) no la usa. Por eso el bundle informativo no entra en la
    ``key`` —que describe lo que el motor consultó— y su identidad viaja en ``ml_probability``.
    """
    impact = api.run_simulate(store, base, "draft", loaded.events, model) if loaded else None
    summary = None
    if impact is not None:
        summary = api.attach_probability(
            api.ml_probability(loaded.events, informative_model), impact["changes"]
        )
    return {
        "key": simulation_key(store, base, loaded, model),
        "at": now_iso(),
        "impact": impact,
        "plan": api.run_plan(store, "draft"),
        "validation": api.run_validate(store, "draft"),
        "ml_probability": summary,
    }


def stale_reasons(result: dict, current_key: dict) -> list[str]:
    names = {
        "source": "la fuente de datos",
        "base": "la revisión base",
        "candidate": "el borrador",
        "model": "la configuración ML",
    }
    return [names[k] for k in names if result["key"].get(k) != current_key.get(k)]
