"""Verificación independiente de conectividad desde la consola (E8, C06).

Reutiliza las sondas del laboratorio E7 (:mod:`aigate.enforcement.demo`): el FIXTURE
``fixtures/agent_probe.py`` dentro del namespace del agente (él y su hijo hacen conexiones
**nuevas**) y un control externo en el namespace del host hacia la **misma** IP y puerto.
Destino, puertos y socket del agente salen de la configuración del servidor
(:meth:`ConsoleConfig.lab`); la web no puede elegir host, puerto ni proceso, así que la
sonda no sirve para escanear ni para alcanzar destinos arbitrarios. No muta el filtro: solo
lee ``status`` (contadores y token) antes y después.

Una conexión fallida aislada o un contador aislado no demuestran un bloqueo. El veredicto
«bloqueo verificado» exige a la vez: revisión efectiva reconciliada con el almacén y estable
durante la sonda (mismo token antes y después), kernel coherente, agente **y** descendiente
sin conexión (timeout), control externo conectado a ese mismo destino, contador del ``drop``
de la regla creciendo con los intentos y una línea base previa en la que ese mismo destino
era alcanzable desde el agente. ``connection_verified`` del helper no se usa: siempre es
``false`` (el helper verifica reglas, no conexiones).
"""

from __future__ import annotations

import atexit
import subprocess
from typing import Any, Final

from aigate.enforcement import demo
from aigate.enforcement.client import EnforcementUnavailable, expected_effective
from aigate.policy import engine
from aigate.policy.events import event_from_dict

from .operations import now_iso
from .services import Console, agent_identity, correlate

FIXTURE_NOTE: Final = (
    "Procesos de prueba (FIXTURE agent_probe.py y su hijo), no agentes LLM reales; el control "
    "externo es el proceso de la consola en el namespace del host."
from aigate.application.services import verification as _owner
)
PORTS: Final = ("allowed", "blocked")
_SERVERS: list[subprocess.Popen] = []

from ._compat import install_forwarding


def servers_ready(lab: demo.LabConfig) -> dict[str, bool]:
    return {
        name: demo.external_probe(lab.host_ip, port, 0.5)["ok"]
        for name, port in (("allowed", lab.allowed_port), ("blocked", lab.blocked_port))
    }


def ensure_servers(lab: demo.LabConfig) -> dict[str, Any]:
    """Start the unprivileged HTTP fixture on the fixed lab ports if it is not answering.

    Los servidores son hijos de este proceso y se terminan al salir (``atexit``).
    """
    ready = servers_ready(lab)
    if all(ready.values()):
        return {"started": False, "ready": ready}
    try:
        started = demo.start_servers(lab)
    except (RuntimeError, OSError) as error:
        return {"started": False, "ready": servers_ready(lab), "error": str(error)}
    if not _SERVERS:
        atexit.register(stop_servers)
    _SERVERS.extend(started)
    return {"started": True, "ready": servers_ready(lab)}


def stop_servers() -> None:
    while _SERVERS:
        server = _SERVERS.pop()
        server.terminate()
        server.wait(timeout=5)


def probe_round(lab: demo.LabConfig) -> dict[str, dict[str, Any]]:
    results: dict[str, dict[str, Any]] = {}
    for name, port in (("allowed", lab.allowed_port), ("blocked", lab.blocked_port)):
        for via in ("agent", "child"):
            try:
                results[f"{via}_{name}"] = demo.agent_probe(lab, port, via)
            except (OSError, ValueError) as error:
                results[f"{via}_{name}"] = {"ok": False, "outcome": f"sonda no disponible: {error}"}
        results[f"external_{name}"] = demo.external_probe(lab.host_ip, port, lab.probe_timeout)
    return results


def expectations(console: Console, revision: str | None) -> dict[str, dict[str, Any]]:
    """E6 decision and installed-plan membership for the fixed lab attempts."""
    lab = console.cfg.lab()
    out: dict[str, dict[str, Any]] = {}
    if revision is None:
        for name in PORTS:
            out[name] = {"action": "ALLOW", "rule_id": None, "installed": False}
        return out
    rules, label = console.store.rules_for(revision)
    plan = engine.assess_revision(rules, label)
    events = [
        event_from_dict(
            {
                "event_id": f"lab-{name}",
                "origin": {"kind": "synthetic", "source": "sonda E8 (FIXTURE)"},
                "orig_h": "10.203.7.2",
                "resp_h": lab.host_ip,
                "resp_p": port,
                "proto": "tcp",
                "direction": "outbound",
                "scope": {"agent": console.cfg.agent, "provenance": "historical"},
            }
        )
        for name, port in (("allowed", lab.allowed_port), ("blocked", lab.blocked_port))
    ]
    for decision in engine.monitor(rules, label, events)["decisions"]:
        name = decision["event_id"].removeprefix("lab-")
        out[name] = {
            "action": decision["action"],
            "rule_id": decision["rule_id"],
            "installed": decision["rule_id"] in plan["install_order"],
        }
    return out


def _reach(result: dict[str, Any]) -> bool:
    return bool(result.get("ok")) and result.get("http_status") == 200


def baseline_for(console: Console, port: str) -> dict[str, Any] | None:
    """Latest evidence in which the agent reached ``port`` without an AIGate drop installed."""
    for item in console.journal.evidences(None):
        probes = item.get("probes") or {}
        if (
            item.get("stable")
            and (item.get("effective") is None)
            and _reach(probes.get(f"agent_{port}", {}))
            and _reach(probes.get(f"child_{port}", {}))
        ):
            return {"evidence": item["id"], "at": item["created_at"]}
    return None


def verdicts(evidence: dict[str, Any], console: Console) -> list[dict[str, Any]]:
    probes = evidence["probes"]
    delta = evidence["counter_delta"]
    stable = evidence["stable"]
    reconciled = evidence["correlation"]["state"] in ("reconciled", "none")
    trusted = stable and reconciled and evidence["kernel_consistent"]
    out: list[dict[str, Any]] = []
    for port in PORTS:
        expected = evidence["expected"][port]
        inside = [probes[f"{w}_{port}"] for w in ("agent", "child")]
        external = probes[f"external_{port}"]
        rule = expected["rule_id"]
        if expected["action"] == "BLOCK" and expected["installed"]:
            timeouts = all(p.get("outcome") == "timeout" for p in inside)
            baseline = baseline_for(console, port)
            grew = delta.get(rule, 0) >= len(inside)
            proven = trusted and timeouts and _reach(external) and grew and baseline is not None
            missing = [
                text
                for ok, text in (
                    (stable, "la revisión efectiva cambió durante la sonda"),
                    (reconciled, "revisión efectiva no reconciliada"),
                    (evidence["kernel_consistent"], "kernel no coherente"),
                    (timeouts, "agente o hijo no fallaron por timeout"),
                    (_reach(external), "el control externo no alcanzó el destino"),
                    (grew, f"el contador de {rule} no creció con los intentos"),
                    (baseline is not None, "sin línea base previa con el destino alcanzable"),
                )
                if not ok
            ]
            out.append(
                {
                    "port": port,
                    "kind": "block",
                    "verdict": "bloqueo verificado" if proven else "bloqueo no verificado",
                    "verified": proven,
                    "rule_id": rule,
                    "baseline": baseline,
                    "missing": missing,
                }
            )
        else:
            reached = all(_reach(p) for p in inside)
            accept_grew = rule is None or not expected["installed"] or delta.get(rule, 0) >= 2
            ok = trusted and reached and _reach(external) and accept_grew
            kind = "exception" if expected["installed"] else "reachable"
            label = {
                "exception": "excepción verificada" if ok else "excepción no verificada",
                "reachable": "conectividad verificada" if ok else "conectividad no verificada",
            }[kind]
            out.append(
                {
                    "port": port,
                    "kind": kind,
                    "verdict": label,
                    "verified": ok,
                    "rule_id": rule,
                    "missing": [] if ok else ["ver sondas y contadores"],
                }
            )
    out.append(
        {
            "port": "blocked",
            "kind": "external_control",
            "verdict": "control externo conserva conectividad"
            if _reach(probes["external_blocked"])
            else "control externo sin conectividad",
            "verified": _reach(probes["external_blocked"]),
            "rule_id": None,
            "missing": [],
        }
    )
    return out


def run(console: Console) -> dict[str, Any]:
    """Probe the fixed lab destinations and correlate with the effective state (no mutation)."""
    lab = console.cfg.lab()
    identity = agent_identity(lab)
    if not identity["ok"]:
        raise RuntimeError(identity["problem"])
    process = identity["process"]
    servers = ensure_servers(lab)
    client = console.client()
    started = now_iso()
    try:
        before = client.status(process)
    except EnforcementUnavailable as error:
        before = None
        helper_error = f"{error.code}: {error}"
    else:
        helper_error = None
    probes = probe_round(lab)
    after = client.status(process) if before is not None else None
    for response in (before, after):
        if response and response.get("reconciled"):
            console.journal.record_recovery("verification", response)
    token_before = expected_effective(before) if before else None
    token_after = expected_effective(after) if after else None
    correlation = correlate(console.store, console.cfg.agent, after)
    effective = ((after or {}).get("current") or {}).get("effective")
    revision = effective["revision"] if effective and correlation["state"] == "reconciled" else None
    counters_before = demo.counters(before) if before else {}
    counters_after = demo.counters(after) if after else {}
    evidence = {
        "started_at": started,
        "finished_at": now_iso(),
        "agent": console.cfg.agent,
        "process": process,
        "namespace": (after or {}).get("namespace"),
        "helper_version": (after or {}).get("helper_version"),
        "helper_error": helper_error,
        "token_before": token_before,
        "token_after": token_after,
        "stable": token_before is not None and token_before == token_after,
        "kernel_consistent": bool((after or {}).get("kernel_consistent")),
        "effective": effective,
        "correlation": correlation,
        "endpoints": {
            "host": lab.host_ip,
            "allowed_port": lab.allowed_port,
            "blocked_port": lab.blocked_port,
        },
        "servers": servers,
        "probes": probes,
        "counters_before": counters_before,
        "counters_after": counters_after,
        "counter_delta": {
            k: counters_after.get(k, 0) - counters_before.get(k, 0) for k in counters_after
        },
        "expected": expectations(console, revision)
        if correlation["state"] in ("reconciled", "none")
        else {p: {"action": "?", "rule_id": None, "installed": False} for p in PORTS},
        "note": FIXTURE_NOTE,
    }
    evidence["verdicts"] = verdicts(evidence, console)
    return console.journal.save_evidence(evidence)


def is_current(evidence: dict[str, Any], status_response: dict[str, Any] | None) -> bool:
    """Evidence describes the current state only if the effective token is still the same."""
    if not status_response or not status_response.get("current"):
        return False
    return evidence.get("token_after") == expected_effective(status_response)
install_forwarding(__name__, (_owner,))
