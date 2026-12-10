"""Fachada común de la CLI (``python -m aigate.policy``) y de la futura consola web.

Cada función devuelve estructuras JSON-serializables. La CLI solo analiza argumentos e
imprime lo que devuelven estas funciones: mismas entradas → misma salida.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence
from pathlib import Path
from typing import Any, Final

from aigate.features.dataset import PROCESSED_ROOT
from aigate.policy import engine
from aigate.policy.events import (
    Event,
    MLEvidence,
    load_events,
    load_manifest,
    replay_session,
    score_events,
)
from aigate.policy.rules import validate_rules
from aigate.policy.store import PolicyStore


def load_source(
    events_path: str | Path | None = None,
    replay: str | None = None,
    processed_root: str | Path = PROCESSED_ROOT,
    manifest: str | Path | None = None,
    agent: str | None = None,
) -> list[Event]:
    """Events from a JSON/JSONL/YAML file or from a captured Zeek session (replay)."""
    if (events_path is None) == (replay is None):
        raise ValueError("indica exactamente una fuente: fichero de eventos o replay")
    if events_path is not None:
        return load_events(events_path)
    return replay_session(
        replay,
        processed_root,
        load_manifest(manifest) if manifest is not None else None,
        agent,
    )


def ml_evidence(events: Sequence[Event], model: str | Path | None) -> dict[str, MLEvidence]:
    """ML scores per event; ``model=None`` → ML no solicitado (estado ``disabled``)."""
    return score_events(events, model)


def ml_probability(events: Sequence[Event], model: str | Path | None) -> dict[str, Any]:
    """Probabilidad de la clase ``agent-like`` por evento, para mostrarla. **No decide nada.**

    Reutiliza el mismo cargador, las mismas validaciones y el mismo esquema de features que
    ``ml_evidence``; la diferencia es el uso: esto solo se publica en la consola (columna
    «Prob. IA (ML)») y el motor de políticas no lo ve, así que ninguna regla cambia por tenerlo.
    Los estados son los mismos que los de la evidencia (``ok``, ``absent``, ``incompatible``,
    ``no_features``, ``invalid_input``) para que la interfaz pueda explicar el ``N/D``.
    """
    evidence = ml_evidence(events, model)
    states = Counter(item.status for item in evidence.values())
    return {
        "model": str(model) if model else None,
        "states": dict(sorted(states.items())),
        "reasons": sorted(
            {item.reason for item in evidence.values() if item.status not in ("ok", "disabled")}
        ),
        "model_versions": sorted(
            {item.model_version for item in evidence.values() if item.model_version}
        ),
        "events": {
            event_id: {"probability": item.score, "state": item.status, "reason": item.reason}
            for event_id, item in evidence.items()
        },
    }


#: Lo que se publica cuando un evento no tiene puntuación: nunca un cero que parezca medición.
NO_PROBABILITY: Final = {
    "probability": None,
    "state": "no_features",
    "reason": "sin puntuación para este evento",
}


def attach_probability(
    probability: dict[str, Any], rows: Sequence[dict[str, Any]]
) -> dict[str, Any]:
    """Pone ``ml_probability`` en cada fila (por ``event_id``) y devuelve el resumen sin el mapa.

    El mapa por evento es un detalle de cálculo; la interfaz solo necesita la probabilidad de la
    fila y el resumen. Las filas que no tengan evento puntuado publican ``N/D`` con su motivo.
    """
    by_event = probability.pop("events", {})
    for row in rows:
        row["ml_probability"] = by_event.get(row.get("event_id"), NO_PROBABILITY)
    return probability


def run_monitor(
    store: PolicyStore, ref: str, events: Sequence[Event], model: str | Path | None = None
) -> dict[str, Any]:
    rules, label = store.rules_for(ref)
    return engine.monitor(rules, label, events, ml_evidence(events, model))


def run_simulate(
    store: PolicyStore,
    base: str,
    candidate: str,
    events: Sequence[Event],
    model: str | Path | None = None,
    examples: int = 5,
) -> dict[str, Any]:
    base_rules, base_label = store.rules_for(base)
    cand_rules, cand_label = store.rules_for(candidate)
    return engine.simulate(
        (base_rules, base_label),
        (cand_rules, cand_label),
        events,
        ml_evidence(events, model),
        examples,
    )


def run_plan(store: PolicyStore, ref: str) -> dict[str, Any]:
    rules, label = store.rules_for(ref)
    return engine.assess_revision(rules, label)


def run_validate(store: PolicyStore, ref: str) -> dict[str, Any]:
    return {"ref": ref, **validate_rules(store.raw_rules_for(ref)).to_dict()}
