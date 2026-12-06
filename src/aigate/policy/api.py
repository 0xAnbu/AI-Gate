"""Fachada común de la CLI (``python -m aigate.policy``) y de la futura consola (E8).

Cada función devuelve estructuras JSON-serializables. La CLI solo analiza argumentos e
imprime lo que devuelven estas funciones: mismas entradas → misma salida.
"""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Any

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
    """E5 scores per event; ``model=None`` → ML no solicitado (estado ``disabled``)."""
    return score_events(events, model)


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
