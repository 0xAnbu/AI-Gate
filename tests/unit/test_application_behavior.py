"""E8: servicios de la consola sobre E5/E6/E7.1, sin Streamlit ni privilegios."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

from aigate.application import config as config_module
from aigate.application.config import ConsoleConfig, ConsoleError
from aigate.application.facade import Console
from aigate.application.services import execution as execution_service
from aigate.application.services import revisions as revisions_service
from aigate.application.services import simulation as sim_service
from aigate.application.services import sources as sources_service
from aigate.application.services import traffic as traffic_service
from aigate.application.services.sources import Source
from aigate.enforcement.client import SudoTransport
from aigate.policy.rules import RuleValidationError, parse_rule

ROOT = Path(__file__).resolve().parents[2]
LAB = Source("fixture", "events-lab-e7.json", "lab")
ENV = {**os.environ, "PYTHONPATH": str(ROOT / "src")}


@pytest.fixture
def cfg(tmp_path) -> ConsoleConfig:
    return ConsoleConfig(
        root=ROOT,
        store_dir=tmp_path / "policy",
        console_dir=tmp_path / "console",
        run_dir=tmp_path / "run",
    )


@pytest.fixture
def console(cfg) -> Console:
    # Sin helper instalado: el transporte sudo apunta a un ejecutable inexistente.
    return Console(cfg, SudoTransport(helper_path=str(cfg.console_dir / "sin-helper")))


def lab_rules() -> list[dict]:
    from aigate.enforcement import demo

    return demo.revision_rules(demo.LabConfig())["nominal"]


def test_sources_are_server_listed_and_keys_cannot_escape(cfg) -> None:
    ids = {s.id for s in sources_service.available_sources(cfg)}
    assert "fixture:events-lab-e7.json" in ids
    for forged in ("../../etc/passwd", "events-port.json/../../x"):
        with pytest.raises(ConsoleError, match="no disponible"):
            traffic_service.load_traffic(cfg, Source("fixture", forged, "x"))
    with pytest.raises(ConsoleError):
        traffic_service.load_traffic(cfg, Source("replay", "../processed", "x"))


def test_upload_validates_format_size_and_content(cfg) -> None:
    with pytest.raises(ConsoleError, match="formato"):
        sources_service.store_upload(cfg, "model.joblib", b"\x80\x04")
    with pytest.raises(ConsoleError, match="MiB"):
        sources_service.store_upload(cfg, "big.json", b"[" + b" " * sources_service.UPLOAD_MAX_BYTES + b"]")
    with pytest.raises(ConsoleError, match="no válido"):
        sources_service.store_upload(cfg, "bad.json", b'[{"event_id": "x", "orig_h": "no-ip"}]')
    data = json.dumps([{"event_id": "solo-id"}]).encode()
    source = sources_service.store_upload(cfg, "../../../tmp/nombre.json", data)
    assert source.key.endswith(".json") and "/" not in source.key  # nombre por contenido
    loaded = traffic_service.load_traffic(cfg, source)
    assert [e.event_id for e in loaded.events] == ["solo-id"]


def test_missing_evidence_is_shown_as_missing(cfg, console) -> None:
    source = sources_service.store_upload(cfg, "e.json", json.dumps([{"event_id": "x"}]).encode())
    decision = traffic_service.monitor(console.store, "head", traffic_service.load_traffic(cfg, source), None)[
        "decisions"
    ][0]
    facets = traffic_service.facets(decision)
    assert facets["category"] == "sin evidencia" and facets["protocol"] == "sin dato"
    assert decision["ts"] is None and decision["observed"]["category"] is None
    assert traffic_service.filter_decisions([decision], {}, (0.0, 1e12)) == []  # sin ts no se ubica
    assert traffic_service.evidence_classes(decision, None) == [
        {"class": "Desconocido", "basis": "sin evidencia de categoría, ámbito ni ML"}
    ]


def test_filters_combine_dimensions_with_and_values_with_or(cfg, console) -> None:
    console.store.save_rules(lab_rules(), "lab", expected_head=None)
    result = traffic_service.monitor(console.store, "head", traffic_service.load_traffic(cfg, LAB), None)
    decisions = result["decisions"]
    blocked = traffic_service.filter_decisions(decisions, {"action": ["BLOCK"]})
    assert {d["event_id"] for d in blocked} == {
        "lab-agent-18443-a",
        "lab-child-18443-a",
        "lab-agent-tls-nosni",
    }
    both = traffic_service.filter_decisions(decisions, {"action": ["BLOCK", "ALLOW"], "protocol": ["udp"]})
    assert [d["event_id"] for d in both] == ["lab-agent-dns"]
    assert traffic_service.facet_options(decisions)["rule"] == [
        "bl-lab-host",
        "por defecto",
        "wl-lab-allowed",
    ]


def test_web_simulation_equals_cli_and_goes_stale(cfg, console) -> None:
    store = console.store
    store.replace_draft(lab_rules())
    loaded = traffic_service.load_traffic(cfg, LAB)
    sim = sim_service.simulate(store, "head", loaded, None)
    cli = subprocess.run(
        [
            sys.executable,
            "-m",
            "aigate.policy",
            "--store",
            str(store.root),
            "simulate",
            "--base",
            "head",
            "--candidate",
            "draft",
            "--events",
            str(ROOT / "fixtures/policy/events-lab-e7.json"),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        env=ENV,
        cwd=ROOT,
        check=True,
    )
    assert sim["impact"] == json.loads(cli.stdout)
    assert sim["impact"]["transitions"] == {"ALLOW→BLOCK": 3}
    assert sim_service.stale_reasons(sim, sim_service.simulation_key(store, "head", loaded, None)) == []
    store.set_enabled("bl-lab-host", False, expected_version=store.draft()["version"])
    assert sim_service.stale_reasons(sim, sim_service.simulation_key(store, "head", loaded, None)) == [
        "el borrador"
    ]


def test_domain_exception_on_shared_ip_never_widens_the_block(cfg, console) -> None:
    rules = yaml.safe_load((ROOT / "fixtures/policy/sni-exception.yaml").read_text())["rules"]
    console.store.save_rules(rules, "sni", expected_head=None)
    source = Source("fixture", "events-sni.json", "sni")
    result = traffic_service.monitor(console.store, "head", traffic_service.load_traffic(cfg, source), None)
    actions = {d["observed"]["domain"]: d["action"] for d in result["decisions"]}
    assert actions == {"permitido.example": "ALLOW", "otro.example": "BLOCK", None: "REVIEW"}
    console.store.replace_draft(rules)
    plan = sim_service.simulate(console.store, "head", None, None)["plan"]
    assert plan["install_order"] == []
    assert "bl-shared-ip" in [m["rule_id"] for m in plan["summary"]["monitor_only"]]
    block = next(d for d in result["decisions"] if d["action"] == "BLOCK")
    assert block["enforcement"]["translatable"] is False


def test_ml_rule_cannot_block_and_incompatible_model_keeps_deterministic(
    cfg, console, tmp_path
) -> None:
    _, issues = parse_rule(
        {
            "id": "ml-x",
            "kind": "ml",
            "action": "BLOCK",
            "scope": "agent:lab-agent",
            "reason": "x",
            "match": {"ml_score_min": 0.9},
        }
    )
    assert "ml_action_forbidden" in {i.code for i in issues}
    with pytest.raises(RuleValidationError):
        console.store.add_rule(
            {
                "id": "ml-x",
                "kind": "ml",
                "action": "BLOCK",
                "scope": "any",
                "reason": "x",
                "match": {"ml_score_min": 0.9},
            }
        )
    bogus = tmp_path / "bundle"
    bogus.mkdir()
    (bogus / "metadata.json").write_text("{}")
    console.store.save_rules(lab_rules(), "lab", expected_head=None)
    loaded = traffic_service.load_traffic(cfg, LAB)
    with_model = traffic_service.monitor(console.store, "head", loaded, bogus)
    without = traffic_service.monitor(console.store, "head", loaded, None)
    assert set(with_model["ml"]["states"]) <= {"absent", "incompatible"}
    assert [d["action"] for d in with_model["decisions"]] == [
        d["action"] for d in without["decisions"]
    ]


def test_without_helper_apply_is_unavailable_but_monitor_works(cfg, console) -> None:
    record = console.refresh_status()
    assert record["error"].startswith("helper_missing")
    view = console.status_view()
    assert not view["apply_ready"]
    assert {c["check"] for c in execution_service.blocking(view["checks"], "apply")} >= {"helper"}
    with pytest.raises(ConsoleError):
        console.prepare("apply", "r0001")
    result = traffic_service.monitor(console.store, "head", traffic_service.load_traffic(cfg, LAB), None)
    assert result["events"] == 6 and result["effective_state"] == "not_applied"


def _status(effective: dict | None) -> dict:
    return {
        "ok": True,
        "namespace": {"netns_id": "5:1", "not_host": True},
        "current": {
            "token": {"epoch": "e", "generation": 3},
            "generation": 3,
            "binding": {"netns_id": "5:1"},
            "effective": effective,
        },
    }


def test_effective_revision_needs_id_digest_and_plan(console) -> None:
    store = console.store
    revision = store.save_rules(lab_rules(), "lab", expected_head=None)
    plan = console.client().revision_payload(revision.id)["plan_digest"]
    good = {"revision": revision.id, "digest": revision.digest, "plan": plan}
    assert revisions_service.correlate(store, "lab-agent", _status(None))["state"] == "none"
    assert revisions_service.correlate(store, "lab-agent", _status(good))["state"] == "reconciled"
    assert (
        revisions_service.correlate(store, "lab-agent", _status(good | {"digest": "0" * 16}))["state"]
        == "mismatch"
    )
    assert (
        revisions_service.correlate(store, "lab-agent", _status(good | {"plan": "0" * 16}))["state"]
        == "plan_mismatch"
    )
    assert (
        revisions_service.correlate(store, "lab-agent", _status(good | {"revision": "r0042"}))["state"]
        == "external"
    )
    assert revisions_service.correlate(store, "lab-agent", None)["state"] == "unknown"


def test_replay_keeps_order_and_relative_intervals(cfg, console) -> None:
    decisions = traffic_service.monitor(console.store, "head", traffic_service.load_traffic(cfg, LAB), None)[
        "decisions"
    ]
    shuffled = decisions[::-1]
    assert traffic_service.replay_frame(shuffled, 0.0)["revealed"][0]["event_id"] == "lab-agent-18080-a"
    view = traffic_service.replay_frame(shuffled, 3.0)
    assert [d["event_id"] for d in view["revealed"]] == [
        "lab-agent-18080-a",
        "lab-agent-18443-a",
        "lab-child-18443-a",
    ]
    assert view["duration"] == 8.0 and not view["done"]
    assert traffic_service.replay_frame(shuffled, 8.0)["done"]
    assert all(d["enforcement"]["network_effect"] is False for d in view["revealed"])


def test_the_presentation_layer_no_longer_escapes_html() -> None:
    """El escapado de HTML desapareció con la capa de presentación Python.

    Su equivalente vive en el frontend: el cuerpo de un tutorial se convierte a
    elementos de React con lista blanca (`features/tours/components/TourOverlay/body.tsx`)
    y los datos del backend se pintan como texto, nunca como markup.
    """
    assert not hasattr(Console, "html")


def test_console_config_rejects_relative_paths_and_unknown_transport() -> None:
    with pytest.raises(ConsoleError):
        ConsoleConfig.from_env({config_module.CONSOLE_ENV: "relativo/consola"})
    with pytest.raises(ConsoleError):
        ConsoleConfig.from_env({config_module.TRANSPORT_ENV: "shell"})
    with pytest.raises(ConsoleError):
        ConsoleConfig.from_env({config_module.TRANSPORT_ENV: "userns-lab"})
