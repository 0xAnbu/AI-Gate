"""Contrato de revisiones correlacionadas (F17) y de la simulación (F20), sin interfaces.

``correlate`` decide si lo que el helper declara efectivo es *la misma* revisión de este almacén
(id + digest + huella del plan del mismo agente): con menos, una evidencia histórica pasaría por
vigente. ``simulate`` delega en el motor de la CLI y firma el resultado con las cuatro identidades
que lo invalidan (fuente, base, borrador, modelo).
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from aigate.application.services import revisions, rules, simulation
from aigate.application.services.sources import LoadedSource, Source
from aigate.enforcement.client import EnforcementClient
from aigate.policy import api
from aigate.policy.store import PolicyStore

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "src"
ENV = {**os.environ, "PYTHONPATH": str(SRC)}


@pytest.fixture
def store(tmp_path) -> PolicyStore:
    policy = PolicyStore(tmp_path / "policy")
    policy.init()
    return policy


@pytest.fixture
def service(store) -> rules.RuleService:
    return rules.RuleService(store)


def lab_rule() -> dict:
    return {
        "id": "bl-lab",
        "kind": "blacklist",
        "reason": "laboratorio",
        "scope": "agent:lab-agent",
        "match": {"dst_net": ["10.203.7.1"]},
    }


def loaded(fingerprint: str = "fp-1") -> LoadedSource:
    return LoadedSource(
        source=Source("fixture", "events-lab.json", "lab"),
        events=[],
        loaded_at="2026-01-01T00:00:00Z",
        fingerprint=fingerprint,
    )


def _status(effective: dict | None) -> dict:
    return {
        "ok": True,
        "namespace": {"netns_id": "5:1", "not_host": True, "scope_id": "netns:5"},
        "current": {
            "token": {"epoch": "e", "generation": 3},
            "generation": 3,
            "binding": {"netns_id": "5:1"},
            "effective": effective,
        },
    }


def _effective(store: PolicyStore, revision: dict) -> dict:
    plan = EnforcementClient(store, "lab-agent", None).revision_payload(revision["id"])
    return {
        "revision": revision["id"],
        "digest": revision["digest"],
        "plan": plan["plan_digest"],
    }


# --- revisiones correlacionadas (C05) -----------------------------------------------------------


def test_correlation_needs_id_digest_and_plan_of_the_same_agent(store, service) -> None:
    service.create(lab_rule())
    revision = service.save("lab", expected_head=None)["revision"]
    good = _effective(store, revision)
    states = {
        "none": revisions.correlate(store, "lab-agent", _status(None))["state"],
        "ok": revisions.correlate(store, "lab-agent", _status(good))["state"],
        "digest": revisions.correlate(store, "lab-agent", _status(good | {"digest": "0" * 16}))[
            "state"
        ],
        "plan": revisions.correlate(store, "lab-agent", _status(good | {"plan": "0" * 16}))[
            "state"
        ],
        "external": revisions.correlate(store, "lab-agent", _status(good | {"revision": "r0042"}))[
            "state"
        ],
        "unknown": revisions.correlate(store, "lab-agent", None)["state"],
    }
    assert states == {
        "none": "none",
        "ok": "reconciled",
        "digest": "mismatch",
        "plan": "plan_mismatch",
        "external": "external",
        "unknown": "unknown",
    }


def test_a_correlation_carries_the_effective_revision_and_its_token(store, service) -> None:
    service.create(lab_rule())
    revision = service.save("lab", expected_head=None)["revision"]
    effective = _effective(store, revision)
    correlation = revisions.correlate(store, "lab-agent", _status(effective))
    assert correlation["effective"] == effective
    assert correlation["label"] == revisions.CORRELATION_LABELS["reconciled"]
    assert (correlation["agent"], correlation["generation"]) == ("lab-agent", 3)
    assert correlation["epoch"] == "e"
    assert correlation["namespace"] == "netns:5"


def test_a_plan_the_helper_cannot_reproduce_is_reported_with_its_reason(store, service) -> None:
    service.create(lab_rule())
    revision = service.save("lab", expected_head=None)["revision"]
    correlation = revisions.correlate(
        store, "lab-agent", _status(_effective(store, revision) | {"plan": "0" * 16})
    )
    assert correlation["state"] == "plan_mismatch"
    assert correlation["store_plan"] != "0" * 16
    assert correlation["label"] == revisions.CORRELATION_LABELS["plan_mismatch"]


# --- simulación (F20) --------------------------------------------------------------------------


def test_simulation_delegates_to_the_policy_engine(store, service, monkeypatch) -> None:
    service.create(lab_rule())
    service.save("lab", expected_head=None)
    calls: list[tuple] = []

    def spy(name: str, real):
        def wrapper(*args, **kwargs):
            calls.append((name, args, kwargs))
            return real(*args, **kwargs)

        return wrapper

    for name in ("run_simulate", "run_plan", "run_validate"):
        monkeypatch.setattr(simulation.api, name, spy(name, getattr(api, name)))
    source = loaded()
    result = simulation.simulate(store, "head", source, None)
    # Mismo motor que la CLI, en este orden y con los mismos argumentos: nada reimplementado.
    assert [call[0] for call in calls] == ["run_simulate", "run_plan", "run_validate"]
    assert calls[0][1] == (store, "head", "draft", source.events, None)
    assert result["impact"] == api.run_simulate(store, "head", "draft", source.events, None)
    assert result["plan"] == api.run_plan(store, "draft")
    assert result["validation"] == api.run_validate(store, "draft")
    assert result["at"]


def test_simulation_without_a_source_still_plans(store, service) -> None:
    service.create(lab_rule())
    service.save("lab", expected_head=None)
    result = simulation.simulate(store, "head", None, None)
    assert result["impact"] is None
    assert result["plan"]["summary"]["meaning"]
    assert result["key"]["source"] is None
    assert result["key"]["model"] is None


def test_simulation_key_pins_source_base_candidate_and_model(store, service) -> None:
    service.create(lab_rule())
    service.save("lab", expected_head=None)
    key = simulation.simulation_key(store, "head", loaded(), None)
    assert key == {
        "source": "fp-1",
        "base": revisions.ref_identity(store, "head"),
        "candidate": revisions.ref_identity(store, "draft"),
        "model": None,
    }
    assert key["base"]["ref"] == service.status()["saved_revision"]


@pytest.mark.parametrize(
    ("change", "expected"),
    [
        ("draft", ["el borrador"]),
        ("base", ["la revisión base"]),
        ("source", ["la fuente de datos"]),
        ("model", ["la configuración ML"]),
    ],
)
def test_staleness_names_every_identity_that_changed(store, service, change, expected) -> None:
    service.create(lab_rule())
    service.save("lab", expected_head=None)
    source = loaded()
    result = simulation.simulate(store, "head", source, None)
    current = simulation.simulation_key(store, "head", source, None)
    assert simulation.stale_reasons(result, current) == []
    if change == "draft":
        service.set_enabled("bl-lab", False, expected_version=service.draft()["version"])
        current = simulation.simulation_key(store, "head", source, None)
    elif change == "base":
        current = simulation.simulation_key(store, "empty", source, None)
    elif change == "source":
        current = simulation.simulation_key(store, "head", loaded("fp-2"), None)
    else:
        current = simulation.simulation_key(store, "head", source, "var/models/m")
    assert simulation.stale_reasons(result, current) == expected


def test_every_identity_change_is_reported_together(store, service) -> None:
    service.create(lab_rule())
    service.save("lab", expected_head=None)
    result = simulation.simulate(store, "head", loaded(), None)
    current = simulation.simulation_key(store, "empty", loaded("fp-2"), "var/models/m")
    assert simulation.stale_reasons(result, current) == [
        "la fuente de datos",
        "la revisión base",
        "la configuración ML",
    ]


# --- adaptadores y fronteras --------------------------------------------------------------------


def test_dashboard_adapter_exposes_the_application_objects() -> None:
    from aigate.dashboard import services

    assert services.simulate is simulation.simulate
    assert services.simulation_key is simulation.simulation_key
    assert services.stale_reasons is simulation.stale_reasons
    assert services.correlate is revisions.correlate
    assert services.CORRELATION_LABELS is revisions.CORRELATION_LABELS
    assert services.ref_identity is revisions.ref_identity


def test_application_revision_and_simulation_modules_load_no_framework() -> None:
    code = (
        "import sys, aigate.application.services.revisions, "
        "aigate.application.services.simulation; "
        "bad = [m for m in ('streamlit', 'fastapi', 'starlette', 'aigate.api', "
        "'aigate.dashboard') if m in sys.modules]; "
        "print(','.join(bad))"
    )
    done = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, encoding="utf-8", env=ENV
    )
    assert done.returncode == 0, done.stderr
    assert done.stdout.strip() == ""
