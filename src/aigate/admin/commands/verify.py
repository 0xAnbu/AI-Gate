"""``verify``: verificación funcional de los seis flujos del laboratorio.

No aplica, restaura, sustituye ni elimina políticas: reutiliza la verificación independiente de la
consola (``aigate.application.services.verification``, expuesta por ``scripts/lab_demo.py verify``),
que sondea el agente, su hijo y un control externo contra los dos puertos fijos y correlaciona el
resultado con la revisión efectiva y los contadores del kernel.

Se distinguen explícitamente: *simulación* (motor de políticas sobre eventos sintéticos),
*decisión* (ALLOW/BLOCK), *aplicación* (tabla instalada), *bloqueo verificado* (fallo con timeout,
contador creciente y control externo conectado) y *recuperación verificada* (rollback y
conectividad de nuevo, que corresponde a ``scripts/lab_demo.py run`` y no a este comando).
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

from .. import context as ctx
from .. import enforcer, lab, paths, proc
from ..console import Console
from ..report import Row, table
from ..runtime import AdminError

PORTS = {"allowed": paths.LAB_ALLOWED_PORT, "blocked": paths.LAB_BLOCKED_PORT}
WHO = {"agent": "Agente", "child": "Hijo", "external": "Control externo"}


def run(context: ctx.Context, options) -> int:
    reporter = context.reporter
    reporter.start()
    instance = context.require_instance()
    release = context.require_release()
    console = Console(context.layout, instance)
    if not console.running():
        raise AdminError(
            f"AI-Gate no está operativo: la consola no responde en {console.url}",
            action="arráncalo con 'sudo ./linux-aigate.sh up' y repite 'verify'",
        )
    failures = 0

    health = console.health()
    if health is None:
        reporter.fail("API", f"sin respuesta en {console.url}")
        return 1
    reporter.ok("API", f"{console.url} (versión {health.get('version')})")

    observed = enforcer.observe(release, instance)
    if observed.compatible:
        reporter.ok("Helper", f"helper {observed.helper_version} con huellas correctas")
    else:
        reporter.fail("Helper", "; ".join(observed.problems[:2]))
        failures += 1

    current = lab.namespace()
    if not current.present or not current.owned:
        reporter.fail("Namespace", f"{paths.NETNS} no está disponible")
        return 1
    identity = current.identity
    if not _members_in_namespace(identity):
        reporter.fail("Namespace", "hay procesos del laboratorio fuera de su namespace")
        failures += 1
    else:
        reporter.ok(
            "Namespace",
            f"{paths.NETNS} {proc.display_netns(identity)} ({len(current.members)} procesos)",
        )

    response = _status(reporter, instance)
    effective = (((response or {}).get("current") or {}).get("effective")) or {}
    revision = effective.get("revision")
    if revision is None:
        reporter.ok("Política efectiva", "NONE (sin revisión aplicada)")
    else:
        reporter.ok("Política efectiva", f"{revision} (vinculada y reconciliada)")
    consistent = (response or {}).get("kernel_consistent")
    if revision is None:
        reporter.skip("Kernel", "sin tabla propia instalada: la coherencia no aplica")
    elif consistent:
        reporter.ok("Kernel", "la tabla instalada coincide con su plan")
    else:
        reporter.fail("Kernel", "la tabla instalada no coincide con su plan")
        failures += 1

    host_before, foreign_before = _snapshot()
    evidence_path = instance.workspace / "var" / "console" / "lab-verify.json"
    code, output = lab.verify_flows(instance, evidence_path)
    context.note(output)
    evidence = _read_evidence(evidence_path)
    if evidence is None:
        reporter.fail(
            "Sondas",
            "no se pudo ejecutar la verificación del laboratorio: "
            + (output.splitlines()[-1] if output else f"código {code}"),
        )
        return 1

    egress = lab.egress()
    if egress.state == "INTERNET":
        reporter.ok("Egreso", f"{egress.state}: {egress.detail}")
    else:
        reporter.fail("Egreso", f"{egress.state}: {egress.detail}")
        failures += 1
    rows, flow_failures = _flow_rows(evidence)
    table([Row("AI-Gate", "RUNNING", "verificación funcional del laboratorio"), *rows])
    failures += flow_failures
    reporter.ok(
        "Estabilidad",
        "token de la revisión efectiva estable durante la sonda"
        if evidence.get("stable")
        else "token inestable durante la sonda",
    )
    if not evidence.get("stable"):
        reporter.fail("Estabilidad", "la revisión efectiva cambió durante la sonda")
        failures += 1

    canonical = evidence.get("correlation") or {}
    reporter.ok(
        "Correlación",
        f"revisión efectiva: {canonical.get('state')}"
        + (f" ({canonical.get('revision')})" if canonical.get("revision") else ""),
    )

    delta = evidence.get("counter_delta") or {}
    if revision is not None and not delta:
        reporter.fail("Contadores", "la revisión efectiva no publica contadores")
        failures += 1
    elif delta:
        reporter.ok(
            "Contadores", ", ".join(f"{rule}={value:+d}" for rule, value in sorted(delta.items()))
        )
    else:
        reporter.skip("Contadores", "sin tabla instalada: no hay contadores que crecer")

    host_after, foreign_after = _snapshot()
    if host_before is not None and host_after is not None and host_before == host_after:
        reporter.ok("Preservación", "ruleset del host intacto")
    else:
        reporter.fail("Preservación", "el ruleset del host cambió durante la verificación")
        failures += 1
    if foreign_before is not None and foreign_after is not None and foreign_before == foreign_after:
        reporter.ok("Ajeno intacto", "tabla testigo del laboratorio sin cambios")
    else:
        reporter.fail("Ajeno intacto", "la tabla ajena del laboratorio cambió")
        failures += 1

    for verdict in evidence.get("verdicts") or []:
        reporter.skip(
            f"Veredicto {verdict.get('kind')}",
            f"{verdict.get('port')}: {verdict.get('verdict')}",
        )

    reporter.summary(
        [
            f"{paths.PRODUCT} verify: {'OK' if failures == 0 else 'FAIL'}",
            f"Evidencia: {evidence_path}",
            "Aplicar, bloquear y recuperar se prueban con "
            "'scripts/lab_demo.py run' en un entorno autorizado.",
        ]
    )
    return 0 if failures == 0 else 1


def _status(reporter, instance) -> dict | None:
    try:
        return enforcer.status(instance.authorized_user)
    except AdminError as error:
        reporter.fail("Helper", error.message)
        return None


def _members_in_namespace(identity: str | None) -> bool:
    current = lab.namespace()
    if identity is None or not current.members:
        return True
    return all(proc.process_netns_identity(pid) == identity for pid in current.members)


def _flow_rows(evidence: dict) -> tuple[list[Row], int]:
    probes = evidence.get("probes") or {}
    expected = evidence.get("expected") or {}
    rows: list[Row] = []
    failures = 0
    for port_name, port in PORTS.items():
        decision = expected.get(port_name) or {}
        blocked = decision.get("action") == "BLOCK" and decision.get("installed")
        for who in ("agent", "child", "external"):
            probe = probes.get(f"{who}_{port_name}") or {}
            reached = bool(probe.get("ok")) and probe.get("http_status") == 200
            # El control externo conserva siempre conectividad por definición del laboratorio.
            want_reach = who == "external" or not blocked
            ok = reached if want_reach else probe.get("outcome") == "timeout"
            if not ok:
                failures += 1
            observed = "conectado" if reached else f"{probe.get('outcome') or 'sin resultado'}"
            wanted = "alcanzable" if want_reach else "bloqueado (timeout)"
            rule = decision.get("rule_id") or "sin regla"
            rows.append(
                Row(
                    f"{WHO[who]} → {paths.LAB_HOST_IP}:{port}",
                    "OK" if ok else "ERROR",
                    f"observado: {observed}; esperado: {wanted} ({rule})",
                )
            )
    return rows, failures


def _snapshot() -> tuple[str | None, str | None]:
    host = subprocess.run(
        ["nft", "-s", "list", "ruleset"], capture_output=True, text=True, timeout=60, check=False
    )
    foreign = subprocess.run(
        [
            "ip",
            "netns",
            "exec",
            paths.NETNS,
            "nft",
            "-s",
            "list",
            "table",
            *lab.WITNESS_TABLE.split(),
        ],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    return (
        host.stdout if host.returncode == 0 else None,
        foreign.stdout if foreign.returncode == 0 else None,
    )


def _read_evidence(path: Path) -> dict | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except OSError, json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None
