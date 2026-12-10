"""Recorrido del laboratorio de red de extremo a extremo con la fachada que usará la consola web.

Lo ejecuta un cliente **sin privilegios** (``scripts/lab_demo.py``) contra el helper
instalado (``SudoTransport``), o el laboratorio en namespace de usuario de las pruebas
(``LocalTransport``). Ambos usan :class:`EnforcementClient` y las mismas peticiones.

Topología (``scripts/lab_setup.sh``): namespace ``aigate-e7`` con ``veth-n-e7`` 10.203.7.2/30;
el host tiene ``veth-h-e7`` 10.203.7.1/30 y sirve el fixture HTTP en dos puertos de esa
misma IP. El «agente» es ``fixtures/agent_probe.py`` (FIXTURE) dentro del namespace, con un
hijo persistente. El control externo es este mismo proceso, en el namespace del host.

Cada paso queda en ``timeline`` con su momento; ``checks`` resume criterio → resultado.
"""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from aigate.enforcement.client import (
    EnforcementClient,
    Transport,
    agent_process,
    expected_effective,
)
from aigate.policy import engine
from aigate.policy.events import event_from_dict
from aigate.policy.store import PolicyStore

AGENT = "lab-agent"


@dataclass
class LabConfig:
    host_ip: str = "10.203.7.1"
    allowed_port: int = 18080
    blocked_port: int = 18443
    agent_socket: Path = Path("/run/user/1000/aigate-e7/agent.sock")
    agent_info: Path = Path("/run/user/1000/aigate-e7/agent.json")
    fixture_server: Path = Path("fixtures/fixture_server.py")
    start_servers: bool = True
    probe_timeout: float = 1.5


def revision_rules(cfg: LabConfig) -> dict[str, list[dict[str, Any]]]:
    """Revisiones explícitas de laboratorio para la IP y los puertos alcanzables."""
    destination = {"dst_net": [f"{cfg.host_ip}/32"], "protocol": ["tcp"], "direction": ["outbound"]}
    nominal = [
        {
            "id": "wl-lab-allowed",
            "kind": "whitelist",
            "scope": f"agent:{AGENT}",
            "reason": (
                f"laboratorio: excepción exacta TCP/{cfg.allowed_port} del destino de laboratorio"
            ),
            "match": destination | {"dst_port": [cfg.allowed_port]},
        },
        {
            "id": "bl-lab-host",
            "kind": "blacklist",
            "scope": f"agent:{AGENT}",
            "reason": "laboratorio: destino de laboratorio bloqueado para el agente",
            "match": destination,
        },
    ]
    conflict = [
        nominal[0] | {"kind": "deterministic", "action": "REVIEW", "priority": 1},
        nominal[1] | {"kind": "deterministic", "action": "BLOCK", "priority": 100},
    ]
    return {"nominal": nominal, "conflict": conflict}


def external_probe(host: str, port: int, timeout: float) -> dict[str, Any]:
    started = time.monotonic()
    result: dict[str, Any] = {"ok": False, "outcome": "error", "http_status": None}
    try:
        with socket.create_connection((host, port), timeout=timeout) as conn:
            conn.sendall(b"GET /health HTTP/1.0\r\nHost: fixture\r\n\r\n")
            line = conn.makefile("rb").readline().decode("latin-1").split()
            result |= {"ok": True, "outcome": "connected"}
            if len(line) >= 2 and line[1].isdigit():
                result["http_status"] = int(line[1])
    except TimeoutError:
        result["outcome"] = "timeout"
    except ConnectionRefusedError:
        result["outcome"] = "refused"
    except OSError as error:
        result["outcome"] = f"error:{error.errno}"
    result["elapsed_ms"] = round((time.monotonic() - started) * 1000, 1)
    return result


def agent_probe(cfg: LabConfig, port: int, via: str) -> dict[str, Any]:
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
        conn.settimeout(cfg.probe_timeout + 5)
        conn.connect(str(cfg.agent_socket))
        payload = {"host": cfg.host_ip, "port": port, "via": via, "timeout": cfg.probe_timeout}
        conn.sendall(json.dumps(payload).encode() + b"\n")
        return json.loads(conn.makefile("rb").readline())


@dataclass
class Recorder:
    timeline: list[dict[str, Any]] = field(default_factory=list)
    checks: list[dict[str, Any]] = field(default_factory=list)

    def step(self, name: str, data: Any) -> Any:
        self.timeline.append(
            {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "step": name, "data": data}
        )
        return data

    def check(self, name: str, passed: bool, detail: Any = None) -> bool:
        self.checks.append({"check": name, "passed": bool(passed), "detail": detail})
        return passed


def counters(status: dict[str, Any]) -> dict[str, int]:
    """Packets per logical rule from a helper ``status`` (``kernel.counters``)."""
    out: dict[str, int] = {}
    for item in status.get("kernel", {}).get("counters", []):
        rule = item["comment"].removeprefix("aigate:rule=").split("#")[0]
        out[rule] = out.get(rule, 0) + int(item["packets"] or 0)
    return out


def start_servers(cfg: LabConfig) -> list[subprocess.Popen]:
    """Unprivileged HTTP fixture on the lab IP and both ports (también lo usa la consola web)."""
    servers = [
        subprocess.Popen(
            [sys.executable, str(cfg.fixture_server), "--host", cfg.host_ip, "--port", str(port)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        for port in (cfg.allowed_port, cfg.blocked_port)
    ]
    deadline = time.monotonic() + 10
    for port in (cfg.allowed_port, cfg.blocked_port):
        while not external_probe(cfg.host_ip, port, 0.5)["ok"]:
            if time.monotonic() > deadline:
                raise RuntimeError(f"el fixture no responde en {cfg.host_ip}:{port}")
            time.sleep(0.1)
    return servers


def probe_round(cfg: LabConfig, rec: Recorder, label: str) -> dict[str, dict[str, Any]]:
    results = {}
    for port_name, port in (("allowed", cfg.allowed_port), ("blocked", cfg.blocked_port)):
        results[f"agent_{port_name}"] = agent_probe(cfg, port, "agent")
        results[f"child_{port_name}"] = agent_probe(cfg, port, "child")
        results[f"external_{port_name}"] = external_probe(cfg.host_ip, port, cfg.probe_timeout)
    return rec.step(f"probes:{label}", results)


def _all_ok(results: dict[str, dict[str, Any]], keys: list[str]) -> bool:
    return all(results[k]["ok"] and results[k]["http_status"] == 200 for k in keys)


def _all_timeout(results: dict[str, dict[str, Any]], keys: list[str]) -> bool:
    return all(results[k]["outcome"] == "timeout" for k in keys)


EVERYONE = [
    f"{who}_{port}" for who in ("agent", "child", "external") for port in ("allowed", "blocked")
]


def e6_trace(store: PolicyStore, cfg: LabConfig, ref: str, process: dict[str, int]) -> dict:
    """Decisión del motor de políticas y plan para los tres intentos del laboratorio."""
    rules, label = store.rules_for(ref)
    evidence = (
        f"proceso {process['pid']} acreditado en vivo por el laboratorio de red "
        "en el namespace del agente; el evento no puede declarar 'verified', "
        "la acreditación viaja en scope"
    )
    agent_scope = {"agent": AGENT, "provenance": "historical", "evidence": evidence}
    external = {"agent": None, "provenance": "external", "evidence": "proceso del host"}
    attempts = [
        ("agent_allowed", "10.203.7.2", cfg.allowed_port, agent_scope),
        ("agent_blocked", "10.203.7.2", cfg.blocked_port, agent_scope),
        ("external_blocked", cfg.host_ip, cfg.blocked_port, external),
    ]
    events = [
        event_from_dict(
            {
                "event_id": name,
                "origin": {"kind": "synthetic", "source": "sonda del laboratorio de red (FIXTURE)"},
                "orig_h": orig,
                "resp_h": cfg.host_ip,
                "resp_p": port,
                "proto": "tcp",
                "direction": "outbound",
                "scope": scope,
            }
        )
        for name, orig, port, scope in attempts
    ]
    result = engine.monitor(rules, label, events)
    plan = engine.assess_revision(rules, label)
    return {
        "revision": label,
        "digest": store.revision(label).digest,
        "decisions": {
            d["event_id"]: {"action": d["action"], "rule_id": d["rule_id"], "basis": d["basis"]}
            for d in result["decisions"]
        },
        "plan": {
            "install_order": plan["install_order"],
            "monitor_only": [m["rule_id"] for m in plan["summary"]["monitor_only"]],
        },
    }


def run(
    cfg: LabConfig,
    transport: Transport,
    store_dir: Path | None = None,
    reopen: Callable[[], Transport] | None = None,
) -> dict[str, Any]:
    """Execute the full lab walkthrough. ``reopen`` builds a fresh transport (restart)."""
    rec = Recorder()
    store = PolicyStore(store_dir or Path(tempfile.mkdtemp(prefix="aigate-e7-store-")))
    store.init()
    client = EnforcementClient(store, AGENT, transport)
    info = json.loads(cfg.agent_info.read_text())
    process = agent_process(info["pid"])
    rec.step("agent_fixture", info | {"accredited_request": process})
    rec.check("fixture del agente con hijo vivo", info["child_pid"] > 0, info)

    servers = start_servers(cfg) if cfg.start_servers else []
    try:
        status = rec.step("status:initial", client.status(process))
        initial_token = expected_effective(status)
        rec.check(
            "estado inicial: sin revisión, kernel coherente, ámbito acreditado, sin recuperación",
            status["ok"]
            and status["current"]["effective"] is None
            and status["kernel_consistent"]
            and status["scope_verified"]
            and status["current"]["recovery"] is None,
            status.get("error") or status.get("problems"),
        )
        base = probe_round(cfg, rec, "baseline")
        rec.check(
            "línea base: agente, hijo y externo alcanzan ambos puertos", _all_ok(base, EVERYONE)
        )

        rules = revision_rules(cfg)
        r1 = store.save_rules(
            rules["nominal"], "laboratorio nominal", expected_head=store.head()
        ).id
        r2 = store.save_rules(
            rules["conflict"], "laboratorio conflicto REVIEW", expected_head=r1
        ).id
        rec.step("revisions", {"nominal": r1, "conflict": r2})
        trace1 = rec.step("e6_trace:nominal", e6_trace(store, cfg, r1, process))
        rec.check(
            "motor de políticas: whitelist específica gana en 18080, blacklist en 18443, "
            "externo por defecto; plan accept antes de drop",
            trace1["decisions"]
            == {
                "agent_allowed": {"action": "ALLOW", "rule_id": "wl-lab-allowed", "basis": "rule"},
                "agent_blocked": {"action": "BLOCK", "rule_id": "bl-lab-host", "basis": "rule"},
                "external_blocked": {"action": "ALLOW", "rule_id": None, "basis": "default"},
            }
            and trace1["plan"]["install_order"] == ["wl-lab-allowed", "bl-lab-host"],
            trace1,
        )

        preview = rec.step("preview:nominal", client.preview(r1, process))
        unchanged = client.status()
        rec.check(
            "preview nominal: accept antes de drop, ámbito acreditado, sin mutar ni avanzar "
            "generación",
            preview["ok"]
            and [e["rule_id"] for e in preview["changes"]["install"]]
            == ["wl-lab-allowed", "bl-lab-host"]
            and preview["scope"]["provenance"] == "verified"
            and unchanged["current"]["effective"] is None
            and expected_effective(unchanged) == initial_token,
            preview.get("error"),
        )
        rec.check(
            "un descendiente del agente comparte el namespace",
            any(m["descendant"] for m in preview["scope"]["descendants"]),
            preview["scope"]["descendants"],
        )

        request_id = f"e7-apply-{uuid.uuid4().hex[:8]}"
        prepared = client.prepare_apply(r1, initial_token, process, request_id)
        applied = rec.step("apply:nominal", client.send(prepared))
        rec.check(
            "aplicación nominal verificada, generación +1 y host/reglas ajenas intactos",
            applied["ok"]
            and applied["result"] == "applied"
            and applied["kernel_consistent"]
            and applied["scope_verified"]
            and applied["connection_verified"] is False
            and applied["current"]["generation"] == initial_token["generation"] + 1
            and applied["preservation"]["host_preserved"]
            and applied["preservation"]["foreign_preserved"],
            applied.get("error"),
        )
        before = counters(client.status())
        blocked = probe_round(cfg, rec, "nominal")
        after_status = rec.step("status:after_nominal_probes", client.status(process))
        after = counters(after_status)
        delta = {k: after.get(k, 0) - before.get(k, 0) for k in after}
        rec.step("counter_delta:nominal", delta)
        rec.check(
            "agente e hijo alcanzan la excepción; el externo alcanza ambos puertos",
            _all_ok(
                blocked, ["agent_allowed", "child_allowed", "external_allowed", "external_blocked"]
            ),
        )
        rec.check(
            "agente e hijo fallan en el puerto bloqueado",
            _all_timeout(blocked, ["agent_blocked", "child_blocked"]),
            {k: blocked[k]["outcome"] for k in ("agent_blocked", "child_blocked")},
        )
        rec.check(
            "contadores: el drop crece con los intentos bloqueados y el accept con los permitidos",
            delta.get("bl-lab-host", 0) >= 2 and delta.get("wl-lab-allowed", 0) >= 2,
            delta,
        )
        rec.check(
            "trazabilidad: cabecera del kernel = revisión, digest y operación aplicadas",
            after_status["kernel"]["header"]["revision"] == r1
            and after_status["kernel"]["header"]["digest"] == store.revision(r1).digest
            and after_status["kernel"]["header"]["op"] == applied["op_id"],
            after_status["kernel"]["header"],
        )

        token_r1 = expected_effective(after_status)
        replay = rec.step("apply:retry_same_request", client.send(prepared))
        again = rec.step("apply:repeat_new_request", client.apply(r1, token_r1, process))
        rec.check(
            "reintento idéntico → resultado histórico; nueva petición igual → already_effective "
            "con ámbito acreditado; sin transición nueva",
            replay.get("replayed") is True
            and replay.get("historical") is True
            and replay["op_id"] == applied["op_id"]
            and again["result"] == "already_effective"
            and again["scope_verified"]
            and again["current"]["generation"] == token_r1["generation"]
            and again["current"]["history"] == after_status["current"]["history"],
            {"replay": replay.get("result"), "again": again.get("result")},
        )
        conflict = client.apply(r2, token_r1, process, request_id)
        dead = client.apply(
            r1, token_r1, {"pid": process["pid"], "starttime": process["starttime"] + 1}
        )
        rec.step("request_id_conflict", conflict.get("error"))
        rec.check(
            "mismo request_id con otra revisión → request_id_conflict; already_effective con "
            "proceso inválido → rechazo",
            conflict["error"]["code"] == "request_id_conflict"
            and dead["result"] == "rejected"
            and dead["error"]["code"].startswith("scope_"),
            {"conflict": conflict.get("error"), "dead": dead.get("error")},
        )

        rejections = {
            "stale": client.apply(r2, initial_token, process),
            "wrong_starttime": client.apply(
                r2, token_r1, {"pid": process["pid"], "starttime": process["starttime"] + 1}
            ),
            "process_outside_netns": client.apply(r2, token_r1, agent_process(os.getpid())),
            "unknown_agent": EnforcementClient(store, "otro-agente", transport).apply(
                r2, token_r1, process
            ),
        }
        tampered = client.revision_payload(r2) | {"plan_digest": "0" * 16}
        rejections["tampered_plan"] = client.send(
            client.build_request(
                "apply",
                revision=tampered,
                agent_process=process,
                expected_effective=token_r1,
            )
        )
        rec.step("rejections", {k: v.get("error") for k, v in rejections.items()})
        still = client.status()
        rec.check(
            "peticiones obsoletas, identidad inválida y plan alterado se rechazan sin mutar",
            all(v["result"] == "rejected" for v in rejections.values())
            and expected_effective(still) == token_r1
            and still["kernel_consistent"],
            {k: v.get("error", {}).get("code") for k, v in rejections.items()},
        )

        trace2 = rec.step("e6_trace:conflict", e6_trace(store, cfg, r2, process))
        preview2 = rec.step("preview:conflict", client.preview(r2, process))
        rec.check(
            "conflicto: el motor de políticas decide REVIEW/BLOCK pero el plan no instala "
            "nada; preview retira accept y drop y explica exclusiones",
            trace2["decisions"]["agent_blocked"]["action"] == "BLOCK"
            and trace2["plan"]["install_order"] == []
            and preview2["ok"]
            and preview2["changes"]["install"] == []
            and {e["rule_id"] for e in preview2["changes"]["remove"]}
            == {"wl-lab-allowed", "bl-lab-host"}
            and {e["rule_id"] for e in preview2["excluded"]} == {"wl-lab-allowed", "bl-lab-host"},
            {"trace": trace2, "excluded": preview2.get("excluded")},
        )
        swap = rec.step("apply:conflict", client.apply(r2, token_r1, process))
        opened = probe_round(cfg, rec, "conflict")
        rec.check(
            "sustitución: el drop anterior ya no opera; la decisión BLOCK no amplía el filtro",
            swap["ok"]
            and swap["kernel_consistent"]
            and swap["installed"] == []
            and _all_ok(opened, EVERYONE),
            swap.get("error"),
        )

        back = rec.step("rollback:to_nominal", client.rollback(expected_effective(swap), process))
        reblocked = probe_round(cfg, rec, "rollback_nominal")
        aba = rec.step("apply:aba_old_token", client.apply(r2, token_r1, process))
        rec.check(
            "rollback: vuelve la nominal y el bloqueo opera; el token antiguo de la misma "
            "revisión queda obsoleto (ABA)",
            back["ok"]
            and back["current"]["effective"]["revision"] == r1
            and back["current"]["generation"] == token_r1["generation"] + 2
            and _all_timeout(reblocked, ["agent_blocked", "child_blocked"])
            and _all_ok(reblocked, ["agent_allowed", "external_blocked"])
            and aba["error"]["code"] == "stale_request",
            {"back": back.get("error"), "aba": aba.get("error")},
        )
        if reopen is not None:
            client = EnforcementClient(store, AGENT, reopen())
        reopened = rec.step("status:reopened", client.status(process))
        rec.check(
            "tras reabrir el cliente, el estado comunicado concuerda con el kernel",
            reopened["kernel_consistent"]
            and reopened["current"]["effective"]["revision"] == r1
            and expected_effective(reopened) == expected_effective(back),
            reopened.get("problems"),
        )
        clean = rec.step("cleanup", client.cleanup(expected_effective(reopened)))
        clean_again = rec.step("cleanup:again", client.cleanup(expected_effective(clean)))
        aba_empty = rec.step("apply:aba_initial_token", client.apply(r1, initial_token, process))
        recovered = probe_round(cfg, rec, "recovered")
        final = rec.step("status:final", client.status())
        rec.check(
            "cleanup: solo objetos propios, repetible, conectividad recuperada y el token de "
            "«sin revisión» inicial queda obsoleto",
            clean["result"] == "cleaned"
            and clean["preservation"]["foreign_preserved"]
            and clean["preservation"]["host_preserved"]
            and clean_again["result"] == "already_clean"
            and aba_empty["error"]["code"] == "stale_request"
            and _all_ok(recovered, EVERYONE)
            and final["kernel_consistent"]
            and not final["kernel"]["exists"],
            {"clean": clean.get("error"), "again": clean_again.get("result")},
        )
    finally:
        for server in servers:
            server.terminate()
            server.wait(timeout=5)
    return {
        "passed": all(c["passed"] for c in rec.checks),
        "checks": rec.checks,
        "timeline": rec.timeline,
    }


def summary(result: dict[str, Any]) -> str:
    lines = [f"Recorrido del laboratorio: {'PASS' if result['passed'] else 'FAIL'}"]
    lines += [f"  [{'ok' if c['passed'] else 'FALLO'}] {c['check']}" for c in result["checks"]]
    return "\n".join(lines)
