"""Evaluador común (MONITOR), aplicabilidad de una revisión y simulación (SIMULATE).

Precedencia (maestro §2): validación del ámbito de aplicación → whitelist → blacklist →
bloqueo determinista → reglas ML → política por defecto (ALLOW con registro).

* Cada selector se evalúa como coincidente, incompatible o **desconocido** (falta el
  dato). Un selector incompatible descarta la regla; uno desconocido la deja como
  candidata si los demás son compatibles.
* Gana la primera regla coincidente (el nivel manda sobre la prioridad). Se examinan las
  candidatas que la preceden: ``REVIEW`` si resolver el dato ausente podría cambiar entre
  bloquear y dejar pasar, o activar una regla explícita de ``REVIEW`` (D-042). Una duda
  solo entre ALLOW y ALERT conserva la decisión respaldada y queda en ``missing_evidence``.
* Una regla ML sin clasificación disponible se omite (D-039) y queda registrado.
* El motor de políticas no produce efectos de red: ``enforcement.state`` es siempre
  ``not_applied`` y el ámbito nunca está verificado en vivo. La traducibilidad para el
  laboratorio de red se expone aparte y no autoriza a aplicar.
"""

from __future__ import annotations

import ipaddress
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

from aigate.features.direction import OUTBOUND, UNKNOWN
from aigate.policy.events import (
    CREDITED_FOR_MATCH,
    ML_DISABLED,
    Event,
    MLEvidence,
    check_unique,
)
from aigate.policy.rules import PORT_PROTOCOLS, SCOPE_ANY, Rule, domain_matches, rules_overlap

MATCH, NO_MATCH, UNKNOWN_EVIDENCE, SKIPPED = "match", "no_match", "unknown", "skipped"
DEFAULT_ACTION: Final = "ALLOW"
DEFAULT_REASON: Final = "sin regla coincidente: política por defecto ALLOW con registro"
NOT_APPLIED: Final = "not_applied"
UNIT: Final = "eventos (flujos completados)"

#: Tabla «selector observado | decisión posible | mecanismo aplicable por el laboratorio de
#: red | limitación».
SELECTOR_TABLE: Final[tuple[dict[str, str], ...]] = (
    {
        "selector": "scope agent:<nombre>",
        "decision": "condición previa de cualquier regla de agente",
        "mechanism": (
            "el laboratorio de red verifica en vivo namespace/cgroup del agente y descendientes"
        ),
        "limitation": "historical/declared/external no acreditan pertenencia actual; sin "
        "verificación no hay efecto de red",
    },
    {
        "selector": "scope any",
        "decision": "ALLOW/ALERT/BLOCK/REVIEW en la decisión",
        "mechanism": "ninguno (solo monitorización)",
        "limitation": "sin punto de aplicación: el firewall del host queda fuera de alcance",
    },
    {
        "selector": "dst_net (IP/CIDR)",
        "decision": "ALLOW/BLOCK/ALERT/REVIEW",
        "mechanism": "nftables ip/ip6 daddr en la tabla AIGate del namespace",
        "limitation": "una IP compartida afecta a todos sus servicios; no distingue SNI",
    },
    {
        "selector": "dst_port",
        "decision": "ALLOW/BLOCK/ALERT/REVIEW",
        "mechanism": "nftables th dport (tcp/udp)",
        "limitation": "solo tcp/udp; ICMP nunca coincide con un selector de puerto",
    },
    {
        "selector": "protocol",
        "decision": "ALLOW/BLOCK/ALERT/REVIEW",
        "mechanism": "nftables meta l4proto",
        "limitation": "tcp, udp, icmp",
    },
    {
        "selector": "direction",
        "decision": "ALLOW/BLOCK/ALERT/REVIEW",
        "mechanism": "outbound: hook output, ct state new, en el namespace",
        "limitation": "inbound/internal/external y reglas sin dirección fuera de outbound: solo "
        "monitorización",
    },
    {
        "selector": "domain (TLS SNI / HTTP Host observado, procedencia conservada)",
        "decision": "ALLOW/BLOCK/ALERT/REVIEW; incompatible si el servicio no lleva nombre "
        "(p. ej. dns); desconocido si falta en TLS/HTTP o si SNI y Host discrepan",
        "mechanism": "ninguno (solo monitorización)",
        "limitation": "nftables no ve el SNI; resolver a IP ampliaría el efecto a una IP "
        "compartida; bloqueo por IP con excepción por nombre = conflicto",
    },
    {
        "selector": "category",
        "decision": "ALLOW/BLOCK/ALERT/REVIEW",
        "mechanism": "ninguno (solo monitorización)",
        "limitation": "derivada de dominio/IP observados con provenance-rules-v1",
    },
    {
        "selector": "ml_score_min (kind ml)",
        "decision": "solo ALERT/REVIEW (D-039)",
        "mechanism": "ninguno",
        "limitation": "score sin calibrar; modelo ausente/incompatible → regla omitida",
    },
)


# --- Coincidencia ------------------------------------------------------------------------


@dataclass(frozen=True)
class MatchResult:
    status: str
    missing: tuple[str, ...] = ()
    detail: str = ""


def match_rule(rule: Rule, event: Event, ml: MLEvidence) -> MatchResult:
    """Tri-state match of one rule against one event."""
    m = rule.match
    missing: list[str] = []
    if rule.scope != SCOPE_ANY:
        provenance = event.scope.provenance
        if provenance == "external":
            return MatchResult(NO_MATCH, detail="referencia fuera del perímetro del agente")
        if provenance in CREDITED_FOR_MATCH:
            if event.scope.agent != rule.agent:
                return MatchResult(NO_MATCH, detail=f"ámbito {event.scope.agent!r}")
        else:
            missing.append(f"scope ({provenance})")
    if m.dst_net:
        if event.resp_h is None:
            missing.append("resp_h")
        elif not any(_in_net(event.resp_h, net) for net in m.dst_net):
            return MatchResult(NO_MATCH, detail="dst_net")
    if m.protocol:
        if event.proto is None:
            missing.append("proto")
        elif event.proto not in m.protocol:
            return MatchResult(NO_MATCH, detail="protocol")
    if m.dst_port:
        if event.proto is not None and event.proto not in PORT_PROTOCOLS:
            return MatchResult(NO_MATCH, detail="dst_port (sin puerto L4)")
        if event.resp_p is None:
            missing.append("resp_p")
        elif not any(lo <= event.resp_p <= hi for lo, hi in m.dst_port):
            return MatchResult(NO_MATCH, detail="dst_port")
    if m.direction:
        if event.direction == UNKNOWN:
            missing.append("direction")
        elif event.direction not in m.direction:
            return MatchResult(NO_MATCH, detail="direction")
    if m.domain:
        names = event.names
        if not names:
            if event.name_capable is False:
                carrier = ",".join(event.service) or event.proto
                return MatchResult(NO_MATCH, detail=f"domain: flujo {carrier} sin SNI ni Host")
            missing.append("domain")
        else:
            hits = [any(domain_matches(p, name) for p in m.domain) for name in names]
            if not any(hits):
                return MatchResult(NO_MATCH, detail="domain")
            if not all(hits):
                missing.append("domain (sni≠http_host)")
    if m.category:
        if event.category is None:
            missing.append("category")
        elif event.category not in m.category:
            return MatchResult(NO_MATCH, detail="category")
    if m.ml_score_min is not None:
        if ml.status != "ok":
            return MatchResult(SKIPPED, detail=f"sin clasificación ML ({ml.status}): {ml.reason}")
        if ml.score < m.ml_score_min:
            return MatchResult(
                NO_MATCH, detail=f"score {ml.score:.6g} < umbral de regla {m.ml_score_min}"
            )
    if missing:
        return MatchResult(UNKNOWN_EVIDENCE, tuple(missing))
    if m.ml_score_min is not None:
        return MatchResult(
            MATCH,
            detail=f"score {ml.score:.6g} ≥ umbral de regla {m.ml_score_min} (umbral del modelo "
            f"{ml.model_threshold}, clase del modelo {ml.predicted_class}, {ml.model_version})",
        )
    return MatchResult(MATCH)


def _in_net(address: str, network: Any) -> bool:
    parsed = ipaddress.ip_address(address)
    return parsed.version == network.version and parsed in network


# --- Aplicabilidad de la revisión ------------------------------------------------------------


def _selector_limits(rule: Rule, *, dns: bool = False) -> list[str]:
    m = rule.match
    limits = []
    if m.domain and not dns:
        limits.append(
            "domain: nftables no ve el SNI y traducirlo a IP ampliaría el efecto a una IP "
            "compartida"
        )
        if m.dst_net or m.dst_port or m.protocol:
            limits.append(
                "domain: el resolutor bloquea el nombre en todos los puertos; una regla con "
                "destino, puerto o protocolo no se reduce a un nombre (usa una regla solo de "
                "nombre)"
            )
    if m.category:
        limits.append("category: derivada de dominio/IP observados, sin traducción fiel")
    if m.ml_score_min is not None or rule.kind == "ml":
        limits.append("ML: solo ALERT/REVIEW, sin efecto de red (D-039)")
    other = [d for d in m.direction if d != OUTBOUND]
    if other:
        limits.append(
            f"direction {other}: el laboratorio de red solo controla conexiones nuevas salientes"
        )
    return limits


def _conditions(rule: Rule, verdict: str) -> dict[str, Any]:
    if rule.agent is None:
        raise ValueError(f"{rule.id}: una condición instalable exige un agente concreto")
    m = rule.match.to_dict()
    return {
        "agent": rule.agent,
        "requires": (
            f"el laboratorio de red verifica en vivo el namespace/cgroup de agent:{rule.agent}"
        ),
        "hook": "output, ct state new (conexiones iniciadas en el namespace)",
        "verdict": verdict,
        **{k: m[k] for k in ("dst_net", "protocol", "dst_port") if k in m},
    }


def _exception_obstacles(higher: Rule, block: Rule, limits: list[str]) -> list[str]:
    """Why ``higher`` cannot be installed as an ``accept`` that protects ``block``'s traffic.

    Una excepción solo es representable si a la vez (D-044): su acción es ALLOW (ALERT y
    REVIEW son solo monitorización), su ámbito es el mismo agente concreto que el bloqueo
    (``scope: any`` no tiene punto de aplicación) y sus selectores son traducibles.
    """
    obstacles = []
    if higher.action != "ALLOW":
        obstacles.append(f"acción {higher.action}: solo monitorización, no se instala como accept")
    if higher.scope == SCOPE_ANY:
        obstacles.append("scope any: sin punto de aplicación en el namespace")
    elif higher.agent != block.agent:
        obstacles.append(f"ámbito {higher.scope} distinto de {block.scope}")
    return obstacles + limits


def _dns_only(rule: Rule) -> bool:
    """¿Este BLOCK se hace cumplir por nombre en el resolutor del perímetro?

    Solo cuando el nombre es el **único** selector: el resolutor bloquea el nombre entero, así que
    un destino, un puerto o un protocolo en la misma regla no se pueden respetar (bloquearían el
    nombre en todo, que es ampliar el efecto). Categoría, ML, ámbito ``any`` y direcciones que no
    son la salida tampoco son representables. El resto sigue siendo monitorización.
    """
    m = rule.match
    if rule.action != "BLOCK" or not m.domain:
        return False
    if m.dst_net or m.dst_port or m.protocol:
        return False
    if rule.kind == "ml" or m.category or m.ml_score_min is not None:
        return False
    if rule.scope == SCOPE_ANY:
        return False
    return all(direction == OUTBOUND for direction in m.direction)


def assess_revision(rules: Sequence[Rule], revision_id: str | None) -> dict[str, Any]:
    """Applicability of the **whole** revision in the lab, with precedence and exceptions."""
    enabled = sorted((r for r in rules if r.enabled), key=Rule.sort_key)
    by_name = {r.id: _dns_only(r) for r in enabled}
    limits = {r.id: _selector_limits(r, dns=by_name[r.id]) for r in enabled}
    entries: dict[str, dict[str, Any]] = {}
    exception_for: dict[str, list[str]] = {}
    for rule in enabled:
        entry: dict[str, Any] = {
            "rule_id": rule.id,
            "kind": rule.kind,
            "action": rule.action,
            "scope": rule.scope,
            "status": "",
            "mechanism": "ninguno",
            "conditions": None,
            "limitations": list(limits[rule.id]),
            "conflicts": [],
            "exceptions": [],
        }
        if rule.scope == SCOPE_ANY:
            entry["limitations"].append("scope any: sin punto de aplicación en el namespace")
        if rule.action == "BLOCK":
            if entry["limitations"]:
                entry["status"] = "monitor_only"
            elif by_name[rule.id]:
                blockers = [
                    higher
                    for higher in enabled
                    if higher.sort_key() < rule.sort_key()
                    and higher.action != "BLOCK"
                    and rules_overlap(higher, rule)
                ]
                if blockers:
                    entry["status"] = "monitor_only"
                    entry["conflicts"] = [
                        {
                            "rule_id": higher.id,
                            "action": higher.action,
                            "obstacles": [
                                "precedencia por nombre: el resolutor no puede exceptuar un nombre"
                            ],
                            "reason": f"{higher.id} ({higher.action}, {higher.scope}) precede a "
                            f"{rule.id} en tráfico común y el resolutor del perímetro no puede "
                            f"exceptuar por nombre; bloquear {rule.id} contradeciría la política",
                        }
                        for higher in blockers
                    ]
                    entry["limitations"].append(
                        "conflicto por precedencia: una regla previa permite ese nombre y el "
                        "resolutor no puede desbloquearlo; detalle en conflicts"
                    )
                else:
                    entry["status"] = "translatable_dns"
                    entry["mechanism"] = "resolutor del perímetro: el nombre no resuelve (NXDOMAIN)"
                    entry["conditions"] = {
                        "agent": rule.agent,
                        "domains": list(rule.match.domain),
                    }
            else:
                for higher in enabled:
                    if higher.sort_key() >= rule.sort_key():
                        break
                    if higher.action == "BLOCK" or not rules_overlap(higher, rule):
                        continue
                    obstacles = _exception_obstacles(higher, rule, limits[higher.id])
                    if obstacles:
                        entry["conflicts"].append(
                            {
                                "rule_id": higher.id,
                                "action": higher.action,
                                "obstacles": obstacles,
                                "reason": f"{higher.id} ({higher.action}, {higher.scope}) precede "
                                f"a {rule.id} en tráfico común y no es representable como "
                                f"excepción ({'; '.join(obstacles)}); instalar {rule.id} "
                                f"bloquearía tráfico que la política resuelve con {higher.action}",
                            }
                        )
                    else:
                        entry["exceptions"].append(higher.id)
                if entry["conflicts"]:
                    entry["status"] = "monitor_only"
                    entry["exceptions"] = []
                    blockers = ", ".join(
                        f"{c['rule_id']} ({c['action']})" for c in entry["conflicts"]
                    )
                    entry["limitations"].append(
                        f"conflicto con regla previa no representable ({blockers}): excluido del "
                        "plan; detalle en conflicts"
                    )
                else:
                    entry["status"] = "translatable"
                    entry["mechanism"] = "nftables drop en la tabla AIGate del namespace"
                    entry["conditions"] = _conditions(rule, "drop")
                    if not rule.match.direction:
                        entry["limitations"].append(
                            "sin dirección: el laboratorio de red solo hará cumplir conexiones "
                            "nuevas salientes; el resto queda en monitorización"
                        )
                    for exception in entry["exceptions"]:
                        exception_for.setdefault(exception, []).append(rule.id)
        elif rule.action in ("ALERT", "REVIEW"):
            entry["status"] = "monitor_only"
            entry["mechanism"] = "registro, sin efecto de red"
        entries[rule.id] = entry
    for rule in enabled:
        entry = entries[rule.id]
        if rule.action != "ALLOW" or entry["status"]:
            continue
        if rule.id in exception_for:
            entry["status"] = "translatable"
            entry["mechanism"] = "nftables accept antes de los drop que exceptúa"
            entry["conditions"] = _conditions(rule, "accept") | {"before": exception_for[rule.id]}
        elif entry["limitations"] and any(
            any(c["rule_id"] == rule.id for c in e["conflicts"]) for e in entries.values()
        ):
            entry["status"] = "monitor_only"
        else:
            entry["status"] = "not_required"
            entry["mechanism"] = "ninguno: ALLOW coincide con la política por defecto"
    translatable = [r.id for r in enabled if entries[r.id]["status"] == "translatable"]
    # Excepciones (accept) antes que los drop; dentro de cada grupo, orden de precedencia.
    install = sorted(translatable, key=lambda rid: entries[rid]["action"] != "ALLOW")
    plan = {
        "revision": revision_id,
        "rules": [entries[r.id] for r in enabled],
        "summary": {
            "translatable": install,
            "translatable_dns": [
                r.id for r in enabled if entries[r.id]["status"] == "translatable_dns"
            ],
            "monitor_only": [
                {"rule_id": r.id, "why": entries[r.id]["limitations"] or ["registro"]}
                for r in enabled
                if entries[r.id]["status"] == "monitor_only"
            ],
            "not_required": [r.id for r in enabled if entries[r.id]["status"] == "not_required"],
            "meaning": "revisión traducible al filtro de red, pendiente de acreditar el ámbito "
            "en vivo; no autoriza a aplicar",
        },
        "excluded": [{"rule_id": r.id, "reason": "deshabilitada"} for r in rules if not r.enabled],
        "install_order": install,
        "requires_live_scope_check": sorted({r.scope for r in enabled if r.scope != SCOPE_ANY}),
        "effective_state": NOT_APPLIED,
        "selector_table": [dict(row) for row in SELECTOR_TABLE],
    }
    _check_plan(plan)
    return plan


def _check_plan(plan: Mapping[str, Any]) -> None:
    """Invariantes que consume el laboratorio de red; un fallo aquí es defecto del motor."""
    by_id = {e["rule_id"]: e for e in plan["rules"]}
    order = plan["install_order"]
    for position, rule_id in enumerate(order):
        entry = by_id[rule_id]
        conditions = entry["conditions"]
        if entry["status"] != "translatable" or not conditions or not conditions.get("agent"):
            raise RuntimeError(f"plan incoherente: {rule_id} sin condiciones instalables")
        missing = [x for x in entry["exceptions"] if x not in order[:position]]
        if conditions["verdict"] == "drop" and (missing or entry["conflicts"]):
            raise RuntimeError(
                f"plan incoherente: drop {rule_id} sin excepciones previas {missing}"
            )
        if any(by_id[x]["conditions"]["agent"] != conditions["agent"] for x in entry["exceptions"]):
            raise RuntimeError(f"plan incoherente: excepción de otro agente en {rule_id}")
    for rule_id in plan["summary"]["translatable_dns"]:
        entry = by_id[rule_id]
        conditions = entry["conditions"]
        if entry["status"] != "translatable_dns" or not conditions or not conditions.get("domains"):
            raise RuntimeError(f"plan incoherente: {rule_id} sin nombres bloqueados")
        if rule_id in order:
            raise RuntimeError(f"plan incoherente: {rule_id} es DNS y entrada del kernel a la vez")
    for entry in plan["rules"]:
        if entry["status"] not in ("translatable", "translatable_dns") and (
            entry["conditions"] is not None
        ):
            raise RuntimeError(
                f"plan incoherente: {entry['rule_id']} no instalable con condiciones"
            )
    if order != plan["summary"]["translatable"]:
        raise RuntimeError("plan incoherente: summary e install_order difieren")


# --- Evaluación --------------------------------------------------------------------------


def _rule_ref(rule: Rule) -> dict[str, Any]:
    return {"rule_id": rule.id, "kind": rule.kind, "action": rule.action}


def relevant_change(candidate: str, base: str) -> bool:
    """Whether missing evidence for a candidate rule requires REVIEW (D-042).

    Sí, si la candidata exige REVIEW explícitamente o si cambiaría entre bloquear y dejar
    pasar. No, si la diferencia es solo ALLOW↔ALERT (u otra sin cambio de conectividad):
    se conserva la decisión respaldada y la duda queda en ``missing_evidence``.
    """
    if candidate == base:
        return False
    return candidate == "REVIEW" or (candidate == "BLOCK") != (base == "BLOCK")


def evaluate_event(
    rules: Sequence[Rule],
    revision_id: str | None,
    event: Event,
    ml: MLEvidence = ML_DISABLED,
    plan: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """One explainable decision. ``rules`` may be in any order; precedence is recomputed."""
    ordered = sorted((r for r in rules if r.enabled), key=Rule.sort_key)
    plan = plan if plan is not None else assess_revision(ordered, revision_id)
    plan_by_rule = {entry["rule_id"]: entry for entry in plan["rules"]}
    trace: list[dict[str, Any]] = []
    uncertain: list[tuple[Rule, MatchResult]] = []
    skipped: list[dict[str, Any]] = []
    winner: Rule | None = None
    winner_detail = ""
    for rule in ordered:
        result = match_rule(rule, event, ml)
        trace.append(
            {**_rule_ref(rule), "result": result.status, "missing": list(result.missing)}
            | ({"detail": result.detail} if result.detail else {})
        )
        if result.status == SKIPPED:
            skipped.append({"rule_id": rule.id, "reason": result.detail})
        elif result.status == UNKNOWN_EVIDENCE:
            uncertain.append((rule, result))
        elif result.status == MATCH:
            winner, winner_detail = rule, result.detail
            break
    # Reglas posteriores que también coinciden: perdieron por precedencia (nivel, prioridad, id).
    position = ordered.index(winner) if winner else len(ordered)
    overridden = [
        {**_rule_ref(r), "priority": r.priority, "lost_to": winner.id}
        for r in ordered[position + 1 :]
        if match_rule(r, event, ml).status == MATCH
    ]
    base_action = winner.action if winner else DEFAULT_ACTION
    blocking = [(r, res) for r, res in uncertain if relevant_change(r.action, base_action)]
    missing = [
        {
            **_rule_ref(r),
            "fields": list(res.missing),
            "changes_action": r.action != base_action,
            "requires_review": relevant_change(r.action, base_action),
        }
        for r, res in uncertain
    ]
    would_be = {
        "action": base_action,
        "rule_id": winner.id if winner else None,
        "basis": "rule" if winner else "default",
    }
    if blocking:
        first, res = blocking[0]
        action, basis, rule_id = "REVIEW", "missing_evidence", first.id
        reason = (
            f"falta {', '.join(res.missing)} para decidir si {first.id} ({first.action}) "
            f"aplica; sin esa regla sería {base_action}"
            + (f" por {winner.id}" if winner else " por defecto")
        )
    elif winner:
        action, basis, rule_id = winner.action, "rule", winner.id
        reason = f"{winner.kind} {winner.id}: {winner.reason}"
        if winner_detail:
            reason += f" — {winner_detail}"
    else:
        action, basis, rule_id, reason = DEFAULT_ACTION, "default", None, DEFAULT_REASON
    return {
        **event.to_dict(),
        "ml": ml.to_dict(),
        "revision": revision_id,
        "action": action,
        "basis": basis,
        "rule_id": rule_id,
        "rule_kind": winner.kind if basis == "rule" and winner else None,
        "reason": reason,
        "would_be": would_be if basis == "missing_evidence" else None,
        "overridden": overridden,
        "missing_evidence": missing,
        "ml_rules_skipped": skipped,
        "trace": trace,
        "enforcement": _enforcement(event, basis, winner, plan_by_rule),
    }


def _enforcement(
    event: Event, basis: str, winner: Rule | None, plan_by_rule: Mapping[str, Any]
) -> dict[str, Any]:
    impediments = ["el motor de políticas no aplica cambios de red: estado efectivo sin aplicar"]
    entry = plan_by_rule.get(winner.id) if winner and basis == "rule" else None
    translatable = bool(entry and entry["status"] == "translatable")
    if basis == "missing_evidence":
        impediments.append("REVIEW por evidencia ausente: no se instala bloqueo")
    elif basis == "default":
        impediments.append("sin regla ganadora: nada que aplicar")
    elif entry and entry["status"] != "translatable":
        impediments.extend(entry["limitations"] or [f"regla {entry['status']}"])
        impediments.extend(c["reason"] for c in entry["conflicts"])
    if translatable and event.direction != OUTBOUND:
        translatable = False
        impediments.append(
            f"dirección {event.direction}: el laboratorio de red solo controla "
            "conexiones nuevas salientes"
        )
    impediments.append(
        f"ámbito pendiente de acreditar en vivo (procedencia {event.scope.provenance}): "
        "el laboratorio de red debe comprobar perímetro y pertenencia antes de aplicar"
    )
    if event.historical:
        impediments.append(
            f"evento histórico ({event.origin_kind}): no se bloquea retroactivamente; "
            "la prueba exige conexiones nuevas"
        )
    return {
        "state": NOT_APPLIED,
        "network_effect": False,
        "translatable": translatable,
        "meaning": "traducible al filtro de red, pendiente de acreditar el ámbito en vivo; "
        "no autoriza a aplicar"
        if translatable
        else "sin traducción fiel al filtro de red",
        "conditions": entry["conditions"] if translatable else None,
        "impediments": impediments,
    }


def _ml_summary(ml: Mapping[str, MLEvidence]) -> dict[str, Any]:
    states = Counter(e.status for e in ml.values())
    reasons = sorted({e.reason for e in ml.values() if e.status not in ("ok", "disabled")})
    versions = sorted({e.model_version for e in ml.values() if e.model_version})
    return {"states": dict(sorted(states.items())), "reasons": reasons, "model_versions": versions}


def monitor(
    rules: Sequence[Rule],
    revision_id: str | None,
    events: Sequence[Event],
    ml: Mapping[str, MLEvidence] | None = None,
) -> dict[str, Any]:
    """MONITOR: decision per event plus totals. Pure: no storage, no network."""
    check_unique(events)
    ml = ml or {}
    plan = assess_revision(rules, revision_id)
    decisions = [
        evaluate_event(rules, revision_id, e, ml.get(e.event_id, ML_DISABLED), plan) for e in events
    ]
    return {
        "mode": "MONITOR",
        "revision": revision_id,
        "unit": UNIT,
        "events": len(decisions),
        "actions": dict(sorted(Counter(d["action"] for d in decisions).items())),
        "sources": sorted({f"{e.origin_kind}:{e.origin_source}" for e in events}),
        "ml": _ml_summary({e.event_id: ml.get(e.event_id, ML_DISABLED) for e in events}),
        "effective_state": NOT_APPLIED,
        "decisions": decisions,
    }


def _brief(decision: Mapping[str, Any]) -> dict[str, Any]:
    return {k: decision[k] for k in ("action", "basis", "rule_id", "reason")}


def simulate(
    base: tuple[Sequence[Rule], str | None],
    candidate: tuple[Sequence[Rule], str | None],
    events: Sequence[Event],
    ml: Mapping[str, MLEvidence] | None = None,
    examples: int = 5,
) -> dict[str, Any]:
    """SIMULATE: compare two revisions on the same events. Pure and reproducible."""
    before = monitor(base[0], base[1], events, ml)
    after = monitor(candidate[0], candidate[1], events, ml)
    changes: list[dict[str, Any]] = []
    kinds: Counter[str] = Counter()
    transitions: Counter[str] = Counter()
    responsible: Counter[str] = Counter()
    for old, new in zip(before["decisions"], after["decisions"], strict=True):
        if old["action"] != new["action"]:
            change = "action"
            transitions[f"{old['action']}→{new['action']}"] += 1
        elif _brief(old) != _brief(new):
            change = "explanation"
        else:
            kinds["unchanged"] += 1
            continue
        kinds[change] += 1
        responsible[new["rule_id"] or old["rule_id"] or "default"] += 1
        changes.append(
            {
                "event_id": new["event_id"],
                "change": change,
                "flow": new["flow"],
                "observed": new["observed"],
                "scope": new["scope"],
                "before": _brief(old),
                "after": _brief(new),
            }
        )
    plan = assess_revision(candidate[0], candidate[1])
    limitations = [
        f"{entry['rule_id']}: {entry['status']}: " + "; ".join(entry["limitations"])
        for entry in plan["rules"]
        if entry["status"] == "monitor_only"
    ]
    if any(e.historical for e in events):
        limitations.append(
            "eventos históricos: la simulación no prueba conectividad; "
            "el laboratorio de red lo demostrará"
        )
    return {
        "mode": "SIMULATE",
        "base": base[1],
        "candidate": candidate[1],
        "unit": UNIT,
        "totals": {
            "events": len(events),
            "action_changed": kinds["action"],
            "explanation_changed": kinds["explanation"],
            "unchanged": kinds["unchanged"],
        },
        "transitions": dict(sorted(transitions.items())),
        "responsible_rules": dict(sorted(responsible.items())),
        "examples": {
            "action": [c for c in changes if c["change"] == "action"][:examples],
            "explanation": [c for c in changes if c["change"] == "explanation"][:examples],
        },
        "changes": changes,
        "limitations": limitations,
        "ml": before["ml"],
        "effective_state": NOT_APPLIED,
    }
