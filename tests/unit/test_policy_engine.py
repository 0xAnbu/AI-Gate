"""Motor de políticas: precedencia, excepciones, evidencia ausente, validación, nombres,
ámbito y simulación.

Datos: fixtures sintéticos de ``fixtures/policy/`` (IPs de documentación) y eventos
construidos aquí. Sin datos privados, modelo, navegador ni privilegios.
"""

from __future__ import annotations

from pathlib import Path

import pytest
import yaml

from aigate.policy import engine
from aigate.policy.events import MLEvidence, event_from_dict, load_events
from aigate.policy.rules import parse_rule, require_rule, validate_rules

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "fixtures" / "policy"
AGENT = {"agent": "lab-agent", "provenance": "historical", "evidence": "test"}


def rules_from(name: str):
    data = yaml.safe_load((FIXTURES / name).read_text(encoding="utf-8"))
    report = validate_rules(data["rules"])
    assert report.ok, report.errors
    return list(report.rules)


def event(event_id: str, resp_p: int | None = 443, **extra):
    base = {
        "event_id": event_id,
        "origin": {"kind": "synthetic", "source": "test"},
        "ts": 1.0,
        "orig_h": "10.203.1.2",
        "orig_p": 50000,
        "resp_h": "198.51.100.20",
        "resp_p": resp_p,
        "proto": "tcp",
        "direction": "outbound",
        "scope": AGENT,
    }
    return event_from_dict(base | extra)


def rule(rule_id: str, kind: str = "blacklist", **extra):
    data = {"id": rule_id, "kind": kind, "scope": "agent:lab-agent", "reason": "test"} | extra
    return require_rule(data)


def decide(rules, ev, ml=None, revision="r-test"):
    return engine.monitor(rules, revision, [ev], {ev.event_id: ml} if ml else None)["decisions"][0]


def by_id(result):
    return {d["event_id"]: d for d in result["decisions"]}


# --- Precedencia y excepción exacta ---------------------------------------------------------


def test_port_exception_precedence_and_external_reference() -> None:
    rules = rules_from("port-exception.yaml")
    events = load_events(FIXTURES / "events-port.json")
    result = by_id(engine.monitor(rules, "r0001", events))

    exc, blocked, ref = (
        result["syn-port-8443"],
        result["syn-port-443"],
        result["syn-ref-443"],
    )
    assert (exc["action"], exc["basis"], exc["rule_id"]) == ("ALLOW", "rule", "wl-lab-8443")
    assert (blocked["action"], blocked["rule_id"]) == ("BLOCK", "bl-lab-dst")
    assert (ref["action"], ref["basis"], ref["rule_id"]) == ("ALLOW", "default", None)
    for decision in result.values():
        assert decision["revision"] == "r0001"
        assert decision["origin"]["kind"] == "synthetic"
        assert decision["reason"]
        assert decision["enforcement"]["state"] == "not_applied"
        assert decision["enforcement"]["network_effect"] is False
    assert ref["scope"]["provenance"] == "external"
    assert blocked["scope"] == {
        "agent": "lab-agent",
        "provenance": "historical",
        "evidence": "FIXTURE: netns aigate-s01 con 10.203.1.2 registrado al capturar",
        "credits_current_membership": False,
    }
    assert blocked["enforcement"]["translatable"] is True
    assert "pendiente de acreditar el ámbito en vivo" in blocked["enforcement"]["meaning"]
    assert blocked["enforcement"]["conditions"]["dst_net"] == ["192.0.2.10/32"]

    plan = engine.assess_revision(rules, "r0001")
    status = {e["rule_id"]: e["status"] for e in plan["rules"]}
    assert status == {"wl-lab-8443": "translatable", "bl-lab-dst": "translatable"}
    assert plan["summary"]["translatable"] == ["wl-lab-8443", "bl-lab-dst"]
    assert plan["summary"]["monitor_only"] == []
    assert plan["install_order"] == ["wl-lab-8443", "bl-lab-dst"]
    assert plan["requires_live_scope_check"] == ["agent:lab-agent"]


def test_two_ports_same_ip_get_different_decisions() -> None:
    rules = rules_from("port-exception.yaml")
    a = decide(rules, event("a", 8443, resp_h="192.0.2.10"))
    b = decide(rules, event("b", 443, resp_h="192.0.2.10"))
    assert a["flow"]["resp_h"] == b["flow"]["resp_h"] == "192.0.2.10"
    assert (a["action"], b["action"]) == ("ALLOW", "BLOCK")


# --- IP compartida con excepción por SNI ---------------------------------------------------


@pytest.mark.parametrize("events_file", ["events-sni.json", "events-sni-otro.json"])
def test_sni_exception_on_shared_ip_is_monitor_only(events_file) -> None:
    rules = rules_from("sni-exception.yaml")
    events = load_events(FIXTURES / events_file)
    result = by_id(engine.monitor(rules, "r1", events))

    expected = {
        "syn-sni-permitido": ("ALLOW", "rule", "wl-permitido"),
        "syn-sni-otro": ("BLOCK", "rule", "bl-shared-ip"),
        "syn-sni-ausente": ("REVIEW", "missing_evidence", "wl-permitido"),
    }
    for event_id, decision in result.items():
        assert (decision["action"], decision["basis"], decision["rule_id"]) == expected[event_id]
    if "syn-sni-ausente" in result:
        review = result["syn-sni-ausente"]
        assert review["missing_evidence"][0]["fields"] == ["domain"]
        assert review["would_be"] == {"action": "BLOCK", "rule_id": "bl-shared-ip", "basis": "rule"}

    # La revisión completa marca el bloqueo por IP como solo monitorización, aunque el
    # replay solo contenga otro.example.
    plan = {e["rule_id"]: e for e in engine.assess_revision(rules, "r1")["rules"]}
    assert plan["bl-shared-ip"]["status"] == "monitor_only"
    assert plan["bl-shared-ip"]["conflicts"][0]["rule_id"] == "wl-permitido"
    assert plan["wl-permitido"]["status"] == "monitor_only"
    summary = engine.assess_revision(rules, "r1")["summary"]
    assert summary["translatable"] == []
    assert {m["rule_id"] for m in summary["monitor_only"]} == {"wl-permitido", "bl-shared-ip"}
    other = result["syn-sni-otro"]["enforcement"]
    assert other["translatable"] is False
    assert any("conflicto" in text for text in other["impediments"])


# --- Correctivo del motor de políticas: excepciones al generar el plan (D-044) ----------------


def port_variant(**changes):
    """Port-exception fixture with per-rule overrides: {rule_id: {field: value}}."""
    data = yaml.safe_load((FIXTURES / "port-exception.yaml").read_text(encoding="utf-8"))
    items = [item | changes.get(item["id"].replace("-", "_"), {}) for item in data["rules"]]
    report = validate_rules(items + changes.get("extra", []))
    assert report.ok, report.errors
    return list(report.rules)


def installable(plan):
    by_id = {e["rule_id"]: e for e in plan["rules"]}
    return [(rid, by_id[rid]["conditions"]["verdict"]) for rid in plan["install_order"]]


@pytest.mark.parametrize("action", ["REVIEW", "ALERT"])
def test_prior_review_or_alert_keeps_the_broad_drop_out_of_the_plan(action) -> None:
    # Caso A. En la base defectuosa el plan instalaba solo el drop y cubría también 8443.
    rules = port_variant(
        wl_lab_8443={"kind": "deterministic", "action": action, "priority": 1},
        bl_lab_dst={"kind": "deterministic", "action": "BLOCK", "priority": 100},
    )
    events = load_events(FIXTURES / "events-port.json")
    result = by_id(engine.monitor(rules, "r0001", events))
    plan = engine.assess_revision(rules, "r0001")
    entries = {e["rule_id"]: e for e in plan["rules"]}

    # Traza 8443: ámbito histórico + selectores → regla y revisión → decisión, sin efecto.
    exc = result["syn-port-8443"]
    assert exc["scope"]["provenance"] == "historical" and exc["scope"]["agent"] == "lab-agent"
    assert (exc["action"], exc["rule_id"], exc["revision"]) == (action, "wl-lab-8443", "r0001")
    assert exc["enforcement"]["state"] == "not_applied"
    # Traza 443: la decisión lógica sigue siendo BLOCK, pero el drop no es instalable.
    blocked = result["syn-port-443"]
    assert (blocked["action"], blocked["rule_id"]) == ("BLOCK", "bl-lab-dst")
    assert blocked["enforcement"]["translatable"] is False
    assert blocked["enforcement"]["state"] == "not_applied"
    assert any("wl-lab-8443" in t for t in blocked["enforcement"]["impediments"])
    assert result["syn-ref-443"]["basis"] == "default"

    assert entries["bl-lab-dst"]["status"] == "monitor_only"
    assert entries["bl-lab-dst"]["conditions"] is None
    assert entries["bl-lab-dst"]["exceptions"] == []
    conflict = entries["bl-lab-dst"]["conflicts"][0]
    assert (conflict["rule_id"], conflict["action"]) == ("wl-lab-8443", action)
    assert conflict["obstacles"][0].startswith(f"acción {action}")
    assert plan["install_order"] == [] and plan["summary"]["translatable"] == []
    assert {m["rule_id"] for m in plan["summary"]["monitor_only"]} == {"wl-lab-8443", "bl-lab-dst"}


def test_global_exception_is_monitor_only_and_never_yields_a_null_agent() -> None:
    # Caso B. En la base defectuosa salía un accept con agent None antes del drop.
    rules = port_variant(wl_lab_8443={"scope": "any"})
    events = load_events(FIXTURES / "events-port.json")
    result = by_id(engine.monitor(rules, "r0001", events))
    plan = engine.assess_revision(rules, "r0001")
    entries = {e["rule_id"]: e for e in plan["rules"]}

    assert (result["syn-port-8443"]["action"], result["syn-port-8443"]["rule_id"]) == (
        "ALLOW",
        "wl-lab-8443",
    )
    assert result["syn-port-443"]["action"] == "BLOCK"
    assert entries["wl-lab-8443"]["status"] == "monitor_only"
    assert entries["bl-lab-dst"]["status"] == "monitor_only"
    assert "scope any" in " ".join(entries["bl-lab-dst"]["conflicts"][0]["obstacles"])
    assert plan["install_order"] == []
    assert all(e["conditions"] is None for e in plan["rules"])
    for decision in result.values():
        assert decision["enforcement"]["conditions"] is None


def test_independent_block_keeps_translatability_and_disabled_exception_stops_conflicting() -> None:
    disjoint = {
        "id": "bl-otro-destino",
        "kind": "blacklist",
        "scope": "agent:lab-agent",
        "reason": "destino disjunto",
        "match": {"dst_net": ["203.0.113.7/32"], "protocol": ["tcp"], "direction": ["outbound"]},
    }
    review = {"kind": "deterministic", "action": "REVIEW", "priority": 1}
    broad = {"kind": "deterministic", "action": "BLOCK", "priority": 100}

    rules = port_variant(wl_lab_8443=review, bl_lab_dst=broad, extra=[disjoint])
    plan = engine.assess_revision(rules, "r")
    assert installable(plan) == [("bl-otro-destino", "drop")]
    assert {e["rule_id"]: e["status"] for e in plan["rules"]}["bl-lab-dst"] == "monitor_only"

    rules = port_variant(
        wl_lab_8443=review | {"enabled": False}, bl_lab_dst=broad, extra=[disjoint]
    )
    plan = engine.assess_revision(rules, "r")
    # Orden de precedencia (D-041): blacklist antes que deterministic.
    assert installable(plan) == [("bl-otro-destino", "drop"), ("bl-lab-dst", "drop")]
    assert plan["excluded"] == [{"rule_id": "wl-lab-8443", "reason": "deshabilitada"}]


def test_nominal_port_exception_installs_exact_accept_before_drop_for_the_agent() -> None:
    plan = engine.assess_revision(rules_from("port-exception.yaml"), "r")
    entries = {e["rule_id"]: e for e in plan["rules"]}
    assert installable(plan) == [("wl-lab-8443", "accept"), ("bl-lab-dst", "drop")]
    assert entries["wl-lab-8443"]["conditions"] | {"requires": None, "hook": None} == {
        "agent": "lab-agent",
        "requires": None,
        "hook": None,
        "verdict": "accept",
        "dst_net": ["192.0.2.10/32"],
        "protocol": ["tcp"],
        "dst_port": [8443],
        "before": ["bl-lab-dst"],
    }
    assert entries["bl-lab-dst"]["exceptions"] == ["wl-lab-8443"]
    assert entries["bl-lab-dst"]["conditions"]["agent"] == "lab-agent"


# --- Evidencia ausente frente a selector incompatible -------------------------------------


def test_missing_evidence_versus_excluding_selector() -> None:
    rules = [
        rule(
            "bl-8443-dom",
            match={"dst_port": [8443], "protocol": ["tcp"], "domain": ["api.ejemplo.org"]},
        )
    ]
    on_443 = decide(rules, event("e443", 443))
    on_8443 = decide(rules, event("e8443", 8443))

    assert (on_443["action"], on_443["basis"]) == ("ALLOW", "default")
    assert on_443["trace"][0]["result"] == "no_match"
    assert on_443["missing_evidence"] == []
    assert (on_8443["action"], on_8443["basis"], on_8443["rule_id"]) == (
        "REVIEW",
        "missing_evidence",
        "bl-8443-dom",
    )
    assert on_8443["missing_evidence"] == [
        {
            "rule_id": "bl-8443-dom",
            "kind": "blacklist",
            "action": "BLOCK",
            "fields": ["domain"],
            "changes_action": True,
            "requires_review": True,
        }
    ]
    assert on_8443["enforcement"]["translatable"] is False


def test_missing_evidence_that_cannot_change_the_action_is_not_review() -> None:
    rules = [rule("wl-dom", kind="whitelist", match={"domain": ["api.ejemplo.org"]})]
    decision = decide(rules, event("e", 443))
    assert (decision["action"], decision["basis"]) == ("ALLOW", "default")
    assert decision["missing_evidence"][0]["changes_action"] is False


# Casos de aceptación de D-042 (redacción del usuario para P-21).

WL_NAME = {"kind": "whitelist", "match": {"domain": ["api.ejemplo.org"]}}
ML_OK = MLEvidence("ok", "", 0.95, 1, 0.5, "v", "c")


def test_d042_dns_flow_makes_name_selector_incompatible_and_keeps_alert() -> None:
    wl = rule("wl-dom", **WL_NAME)
    ml = rule("ml", kind="ml", action="ALERT", match={"ml_score_min": 0.9})
    dns = event("dns", 53, proto="udp", resp_h="1.1.1.1", service="dns")
    decision = decide([wl, ml], dns, ml=ML_OK)
    assert (decision["action"], decision["rule_id"]) == ("ALERT", "ml")
    assert decision["missing_evidence"] == []
    assert decision["trace"][0]["result"] == "no_match"
    assert decision["trace"][0]["detail"] == "domain: flujo dns sin SNI ni Host"


def test_d042_tls_without_sni_and_exception_that_could_avoid_block_is_review() -> None:
    wl = rule("wl-dom", **WL_NAME)
    bl = rule("bl-ip", match={"dst_net": ["198.51.100.20/32"]})
    decision = decide([wl, bl], event("tls", 443, service="ssl"))
    assert (decision["action"], decision["basis"], decision["rule_id"]) == (
        "REVIEW",
        "missing_evidence",
        "wl-dom",
    )
    assert decision["would_be"]["rule_id"] == "bl-ip"


def test_d042_unknown_name_against_valid_ml_alert_keeps_alert_and_records_it() -> None:
    wl = rule("wl-dom", **WL_NAME)
    ml = rule("ml", kind="ml", action="ALERT", match={"ml_score_min": 0.9})
    decision = decide([wl, ml], event("tls", 443, service="ssl"), ml=ML_OK)
    assert (decision["action"], decision["rule_id"]) == ("ALERT", "ml")
    assert decision["missing_evidence"] == [
        {
            "rule_id": "wl-dom",
            "kind": "whitelist",
            "action": "ALLOW",
            "fields": ["domain"],
            "changes_action": True,
            "requires_review": False,
        }
    ]


def test_d042_explicit_review_rule_that_could_win_produces_review() -> None:
    review = rule(
        "rv-dom", kind="deterministic", action="REVIEW", match={"domain": ["api.ejemplo.org"]}
    )
    decision = decide([review], event("tls", 443, service="ssl"))
    assert (decision["action"], decision["basis"], decision["rule_id"]) == (
        "REVIEW",
        "missing_evidence",
        "rv-dom",
    )
    assert decision["missing_evidence"][0]["fields"] == ["domain"]


def test_sni_and_host_are_kept_apart_and_a_discrepancy_is_unknown() -> None:
    bl = rule("bl-ip", match={"dst_net": ["198.51.100.20/32"]})
    wl = rule("wl-dom", **WL_NAME)
    both = event("e", 443, service="http,ssl", sni="api.ejemplo.org", http_host="otro.example:8080")
    decision = decide([wl, bl], both)
    assert decision["observed"] | {"category": None} == {
        "sni": "api.ejemplo.org",
        "http_host": "otro.example",
        "domain": None,
        "domain_conflict": True,
        "service": ["http", "ssl"],
        "category": None,
    }
    assert decision["action"] == "REVIEW"
    assert decision["missing_evidence"][0]["fields"] == ["domain (sni≠http_host)"]
    agree = event("f", 443, sni="API.ejemplo.org.", http_host="api.ejemplo.org")
    assert decide([wl, bl], agree)["rule_id"] == "wl-dom"


# --- Validación y orden ---------------------------------------------------------------------


def test_validation_errors_are_per_field() -> None:
    base = {"kind": "blacklist", "scope": "agent:lab-agent", "reason": "r"}
    report = validate_rules(
        [
            base | {"id": "dup", "match": {"protocol": ["tcp"]}},
            base | {"id": "dup", "match": {"protocol": ["udp"]}},
            base | {"id": "bad-cidr", "match": {"dst_net": ["192.0.2.300/32"]}},
            base | {"id": "host-bits", "match": {"dst_net": ["192.0.2.10/24"]}},
            base | {"id": "bad-port", "match": {"dst_port": [65536]}},
        ]
    )
    assert not report.ok
    found = {(i.rule_id, i.field, i.code) for i in report.errors}
    assert ("dup", "id", "duplicate_id") in found
    assert ("bad-cidr", "match.dst_net[0]", "invalid_cidr") in found
    assert ("host-bits", "match.dst_net[0]", "invalid_cidr") in found
    assert ("bad-port", "match.dst_port[0]", "port_out_of_range") in found
    _, issues = parse_rule({"id": "x", "kind": "blacklist", "reason": "r", "scope": "everywhere"})
    assert {(i.field, i.code) for i in issues} == {("scope", "invalid_scope")}


def test_equivalent_and_partial_overlap_warnings() -> None:
    m = {"dst_net": ["192.0.2.0/24"], "protocol": ["tcp"]}
    base = {"kind": "blacklist", "scope": "agent:lab-agent", "reason": "r"}
    report = validate_rules(
        [
            base | {"id": "a", "match": m},
            base | {"id": "b", "match": m},
            base | {"id": "c", "match": {"dst_net": ["192.0.2.128/25", "203.0.113.0/24"]}},
            base | {"id": "d", "match": {"dst_net": ["203.0.113.0/24"], "protocol": ["udp"]}},
        ]
    )
    codes = {(w.rule_id, w.related, w.code) for w in report.warnings}
    assert ("b", ("a",), "equivalent") in codes
    assert ("c", ("a",), "overlap") in codes
    assert not any(w.rule_id == "d" and "a" in w.related for w in report.warnings)


def test_disabled_rule_is_out_of_evaluation_and_plan() -> None:
    disabled = rule("bl-off", match={"dst_net": ["198.51.100.20/32"]}, enabled=False)
    decision = decide([disabled], event("e"))
    assert (decision["action"], decision["basis"], decision["trace"]) == ("ALLOW", "default", [])
    plan = engine.assess_revision([disabled], "r")
    assert plan["rules"] == []
    assert plan["excluded"] == [{"rule_id": "bl-off", "reason": "deshabilitada"}]


def test_same_level_tie_break_is_independent_of_input_order() -> None:
    a = rule("det-a", kind="deterministic", action="ALERT", match={"protocol": ["tcp"]})
    b = rule("det-b", kind="deterministic", action="BLOCK", match={"protocol": ["tcp"]})
    ev = event("e")
    assert decide([a, b], ev)["rule_id"] == decide([b, a], ev)["rule_id"] == "det-a"
    b_first = require_rule(b.to_dict() | {"priority": 10})
    assert decide([a, b_first], ev)["rule_id"] == "det-b"


def test_level_beats_priority_and_the_loser_is_reported() -> None:
    # D-041: una blacklist con prioridad 1 pierde frente a una whitelist coincidente con 100.
    bl = rule("bl-ip", priority=1, match={"dst_net": ["198.51.100.20/32"]})
    wl = rule("wl-ip", kind="whitelist", priority=100, match={"dst_net": ["198.51.100.0/24"]})
    decision = decide([bl, wl], event("e"))
    assert (decision["action"], decision["rule_id"]) == ("ALLOW", "wl-ip")
    assert decision["overridden"] == [
        {
            "rule_id": "bl-ip",
            "kind": "blacklist",
            "action": "BLOCK",
            "priority": 1,
            "lost_to": "wl-ip",
        }
    ]


# --- Coincidencia de nombres ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("observed", "exact", "wildcard"),
    [
        ("permitido.example", True, False),
        ("sub.permitido.example", False, True),
        ("a.b.permitido.example", False, True),
        ("falso-permitido.example", False, False),
        ("permitido.example.otro", False, False),
        ("PERMITIDO.example.", True, False),
    ],
)
def test_domain_matching_respects_label_boundaries(observed, exact, wildcard) -> None:
    ev = event("e", sni=observed)
    for pattern, expected in (("permitido.example", exact), ("*.permitido.example", wildcard)):
        wl = rule("wl", kind="whitelist", match={"domain": [pattern]})
        decision = decide([wl], ev)
        assert (decision["basis"] == "rule") is expected, (pattern, observed)


# --- Autoridad y procedencia del ámbito -------------------------------------------------------


@pytest.mark.parametrize(
    ("scope", "action", "basis"),
    [
        ({"agent": None, "provenance": "unknown"}, "REVIEW", "missing_evidence"),
        ({"agent": "lab-agent", "provenance": "declared"}, "REVIEW", "missing_evidence"),
        ({"agent": None, "provenance": "external"}, "ALLOW", "default"),
        ({"agent": "lab-agent", "provenance": "historical"}, "BLOCK", "rule"),
        ({"agent": "otro-agente", "provenance": "historical"}, "ALLOW", "default"),
    ],
)
def test_scope_provenance_never_credits_current_membership(scope, action, basis) -> None:
    bl = rule("bl", match={"dst_net": ["198.51.100.20/32"]})
    decision = decide(
        [bl], event("e", scope=scope), ml=MLEvidence("ok", "", 0.99, 1, 0.5, "v", "c")
    )
    assert (decision["action"], decision["basis"]) == (action, basis)
    assert decision["scope"]["provenance"] == scope["provenance"]
    assert decision["scope"]["credits_current_membership"] is False
    assert decision["enforcement"]["network_effect"] is False
    impediments = decision["enforcement"]["impediments"]
    assert any("pendiente de acreditar en vivo" in t for t in impediments)
    if basis == "missing_evidence":
        assert decision["missing_evidence"][0]["fields"] == [f"scope ({scope['provenance']})"]


def test_scope_verified_cannot_be_claimed_by_an_event_file() -> None:
    with pytest.raises(ValueError, match="laboratorio de red"):
        event("e", scope={"agent": "lab-agent", "provenance": "verified"})


# --- Simulación entre revisiones --------------------------------------------------------------


def test_simulation_empty_versus_port_exception() -> None:
    rules = rules_from("port-exception.yaml")
    events = load_events(FIXTURES / "events-port.json")
    first = engine.simulate(([], "empty"), (rules, "draft"), events)
    again = engine.simulate(([], "empty"), (rules, "draft"), events)

    assert first == again
    assert first["unit"] == "eventos (flujos completados)"
    assert first["totals"] == {
        "events": 3,
        "action_changed": 1,
        "explanation_changed": 1,
        "unchanged": 1,
    }
    assert first["transitions"] == {"ALLOW→BLOCK": 1}
    changes = {c["event_id"]: c for c in first["changes"]}
    assert changes["syn-port-443"]["after"]["rule_id"] == "bl-lab-dst"
    assert changes["syn-port-8443"]["change"] == "explanation"
    assert changes["syn-port-8443"]["before"]["basis"] == "default"
    assert changes["syn-port-8443"]["after"]["rule_id"] == "wl-lab-8443"
    assert "syn-ref-443" not in changes
    assert first["responsible_rules"] == {"bl-lab-dst": 1, "wl-lab-8443": 1}


# --- Bloqueo por nombre en el resolutor del perímetro ---------------------------------------


def test_a_domain_block_is_enforced_by_the_perimeter_resolver() -> None:
    """El nombre no se traduce a IP: lo bloquea el resolutor del namespace (NXDOMAIN)."""
    rules = [rule("bl-google", action="BLOCK", priority=100, match={"domain": ["google.com"]})]
    plan = engine.assess_revision(rules, "r-dominio")
    entry = plan["rules"][0]
    assert entry["status"] == "translatable_dns"
    assert "NXDOMAIN" in entry["mechanism"]
    assert entry["conditions"] == {"agent": "lab-agent", "domains": ["google.com"]}
    assert plan["summary"]["translatable_dns"] == ["bl-google"]
    # Nada llega al filtro del kernel: no hay dirección ni puerto que traducir.
    assert plan["install_order"] == []
    assert plan["summary"]["translatable"] == []


def test_a_domain_block_with_a_port_stays_monitoring_to_avoid_over_blocking() -> None:
    """El resolutor bloquea el nombre en todos los puertos: una regla con puerto no cabe."""
    rules = [
        rule(
            "bl-google-443",
            action="BLOCK",
            priority=100,
            match={"domain": ["google.com"], "dst_port": [443], "protocol": ["tcp"]},
        )
    ]
    plan = engine.assess_revision(rules, "r-dominio")
    entry = plan["rules"][0]
    assert entry["status"] == "monitor_only"
    assert any("todos los puertos" in limit for limit in entry["limitations"])
    assert plan["summary"]["translatable_dns"] == []


def test_a_precedent_allow_keeps_the_domain_block_out_of_the_resolver() -> None:
    """El resolutor no sabe exceptuar por nombre: si una regla previa permite, no se bloquea."""
    rules = [
        rule("wl-google", kind="whitelist", priority=1, match={"domain": ["google.com"]}),
        rule("bl-google", action="BLOCK", priority=100, match={"domain": ["google.com"]}),
    ]
    plan = engine.assess_revision(rules, "r-dominio")
    entry = plan["rules"][1]
    assert entry["status"] == "monitor_only"
    assert [c["rule_id"] for c in entry["conflicts"]] == ["wl-google"]
    assert plan["summary"]["translatable_dns"] == []


def test_a_domain_block_without_a_concrete_agent_stays_monitoring() -> None:
    rules = [
        require_rule(
            {
                "id": "bl-any",
                "kind": "blacklist",
                "action": "BLOCK",
                "scope": "any",
                "reason": "prueba",
                "match": {"domain": ["google.com"]},
            }
        )
    ]
    plan = engine.assess_revision(rules, "r-dominio")
    assert plan["rules"][0]["status"] == "monitor_only"
    assert plan["summary"]["translatable_dns"] == []
