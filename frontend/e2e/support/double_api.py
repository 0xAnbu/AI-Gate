#!/usr/bin/env python3
"""Arranque de la consola con un **doble inyectado** del helper, solo para el arnés T10.

Uso exclusivo de ``frontend/e2e/enforcement.mjs``: no forma parte del producto, no se empaqueta y
no se sirve. Existe porque el transporte real de Linux es una regla fija (``sudo -n
/usr/local/libexec/aigate-enforcer``) y en esta máquina no hay helper autorizado: el arnés de
navegador ejerce igualmente la cadena preparar → confirmar → resolver, pero **con un doble
explícito** que habla el mismo protocolo. El escenario lo declara en su informe y la validación
real queda pendiente para T16 (``lab_status.md``).

    python frontend/e2e/support/double_api.py --port 8599

El modo del doble se lee de ``$AIGATE_T10_DOUBLE_MODE`` (fichero de una línea que escribe el
arnés) en cada llamada. Los tokens se combinan separados por comas: ``lost`` (la mutación se
ejecuta y la respuesta se pierde), ``failed`` (el helper declara un fallo), ``unavailable`` (no
hay helper) y ``recovery:<código>`` (el helper declara esa recuperación en ``current.recovery``,
por ejemplo ``recovery:netns_changed``).
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[3]
if str(ROOT / "src") not in sys.path:
    sys.path.insert(0, str(ROOT / "src"))

from aigate.api.app import create_app  # noqa: E402
from aigate.api.security import ApiSettings  # noqa: E402
from aigate.application.config import ConsoleConfig  # noqa: E402
from aigate.application.facade import Console  # noqa: E402
from aigate.application.services import verification as verification_service  # noqa: E402
from aigate.enforcement.client import EnforcementUnavailable, agent_process  # noqa: E402
from aigate.enforcement.helper import HELPER_VERSION  # noqa: E402

RESULTS = {
    "apply": "applied",
    "rollback": "rolled_back",
    "cleanup": "cleaned",
    "rebind": "rebound",
}


def helper_status(generation: int = 3, recovery: str | None = None) -> dict[str, Any]:
    """Estado coherente del helper doble, con la recuperación que el arnés pida."""
    return {
        "ok": True,
        "helper_version": HELPER_VERSION,
        "scope_verified": True,
        "namespace": {"not_host": True, "scope_id": "net:[1]"},
        "kernel_consistent": True,
        "current": {
            "token": {"epoch": "e", "generation": generation},
            "generation": generation,
            "recovery": None if recovery is None else {"code": recovery, "detail": "doble"},
            "pending": None,
            "effective": None,
            "history": [],
        },
    }


class DoubleTransport:
    """Transporte del helper con el mismo protocolo y modos controlables por el arnés."""

    def __init__(self) -> None:
        self.generation = 3
        self.executed: list[str] = []
        self.mode_file = Path(os.environ.get("AIGATE_T10_DOUBLE_MODE", "/tmp/aigate-t10-mode"))

    def modes(self) -> set[str]:
        try:
            raw = self.mode_file.read_text(encoding="utf-8").strip()
        except OSError:
            return set()
        return {token.strip() for token in raw.split(",") if token.strip()}

    def recovery(self) -> str | None:
        for token in self.modes():
            if token.startswith("recovery:"):
                return token.split(":", 1)[1] or None
        return None

    def call(self, request: dict[str, Any]) -> dict[str, Any]:
        op = request.get("op")
        modes = self.modes()
        recovery = self.recovery()
        if "unavailable" in modes:
            raise EnforcementUnavailable("helper_missing", "no hay helper disponible")
        if op == "status":
            return helper_status(self.generation, recovery)
        if op == "preview":
            return {
                "ok": True,
                "current": helper_status(self.generation, recovery)["current"],
                "changes": ["+bl-lab-host", "-wl-lab-allowed"],
            }
        self.executed.append(str(request.get("request_id")))
        if "failed" in modes:
            return {"ok": False, "result": "failed", "op_id": f"h{len(self.executed)}"}
        if "lost" in modes:
            raise EnforcementUnavailable("transport_timeout", "sin respuesta del helper")
        return {"ok": True, "result": RESULTS.get(str(op), "applied"), "op_id": f"h{len(self.executed)}"}


def verification_evidence(mode: str, token: dict[str, Any]) -> dict[str, Any]:
    """Evidencia de una sonda que **no** se ejecutó, con la forma real de ``run()``.

    El arnés de T11 sustituye las sondas del laboratorio (que exigirían namespace y privilegios)
    por esta evidencia determinista, y declara el doble en su informe.
    """
    block, exception, control = _verdicts(mode)
    return {
        "started_at": "2026-01-02T00:00:00Z",
        "finished_at": "2026-01-02T00:00:02Z",
        "agent": "lab-agent",
        "process": {"pid": os.getpid(), "ok": True},
        "namespace": "net:[1]",
        "helper_version": HELPER_VERSION,
        # El servidor publica `helper_error` como CADENA `"<código>: <detalle>"`
        # (`application/services/verification.py`), no como objeto: el doble dice lo mismo.
        "helper_error": (
            "helper_unavailable: el helper no respondió a la consulta de estado"
            if mode == "unknown"
            else None
        ),
        "token_before": token,
        "token_after": token,
        "stable": mode != "stale",
        "kernel_consistent": mode != "stale",
        "effective": None,
        "correlation": {
            "state": "none",
            "label": "Sin revisión efectiva que correlacionar",
            "agent": "lab-agent",
            "effective": None,
            "namespace": "net:[1]",
        },
        "endpoints": {"host": "10.203.7.1", "allowed_port": 8443, "blocked_port": 9443},
        "servers": {"started": False, "ready": {"allowed": True, "blocked": True}},
        "probes": {
            "agent_allowed": {"ok": True, "outcome": "http_200", "http_status": 200, "elapsed_ms": 4},
            "child_allowed": {"ok": True, "outcome": "http_200", "http_status": 200, "elapsed_ms": 6},
            "external_allowed": {
                "ok": True,
                "outcome": "http_200",
                "http_status": 200,
                "elapsed_ms": 3,
            },
            "agent_blocked": {
                "ok": False,
                "outcome": "timeout" if mode != "mismatch" else "http_200",
                "http_status": None if mode != "mismatch" else 200,
                "elapsed_ms": 800,
            },
            "child_blocked": {
                "ok": False,
                "outcome": "timeout",
                "http_status": None,
                "elapsed_ms": 800,
            },
            "external_blocked": {
                "ok": True,
                "outcome": "http_200",
                "http_status": 200,
                "elapsed_ms": 2,
            },
        },
        "counters_before": {"lab-drop-blocked": 4},
        "counters_after": {"lab-drop-blocked": 6 if mode == "ok" else 4},
        "counter_delta": {"lab-drop-blocked": 2 if mode == "ok" else 0},
        "expected": {
            "allowed": {"action": "ALLOW", "rule_id": None, "installed": False},
            "blocked": {"action": "BLOCK", "rule_id": "lab-drop-blocked", "installed": True},
        },
        "note": "Evidencia del DOBLE del arnés T11: las sondas no se ejecutaron (sin laboratorio autorizado).",
        "verdicts": [exception, block, control],
    }


def _verdicts(mode: str) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    """Los tres veredictos del puerto bloqueado y sus motivos, según el modo pedido."""
    missing = {
        "mismatch": ["el agente alcanzó el destino bloqueado (no hubo timeout)"],
        "stale": ["la revisión efectiva cambió durante la sonda", "kernel no coherente"],
        "unknown": ["revisión efectiva no reconciliada"],
    }.get(mode, [])
    block = {
        "port": "blocked",
        "kind": "block",
        "verdict": "bloqueo verificado" if mode == "ok" else "bloqueo no verificado",
        "verified": mode == "ok",
        "rule_id": "lab-drop-blocked",
        "missing": [] if mode == "ok" else missing or ["ver sondas y contadores"],
    }
    exception = {
        "port": "allowed",
        "kind": "reachable",
        "verdict": "conectividad verificada",
        "verified": True,
        "rule_id": None,
        "missing": [],
    }
    control = {
        "port": "blocked",
        "kind": "external_control",
        "verdict": "control externo conserva conectividad",
        "verified": True,
        "rule_id": None,
        "missing": [],
    }
    return block, exception, control


HISTORICAL = {
    "started_at": "2026-01-01T00:00:00Z",
    "finished_at": "2026-01-01T00:00:01Z",
    "agent": "lab-agent",
    "process": {"pid": 1, "ok": True},
    "namespace": "net:[1]",
    "helper_version": HELPER_VERSION,
    "helper_error": None,
    #: Token anterior: ya no describe el estado efectivo, así que el servidor la publica histórica.
    "token_after": {"epoch": "e", "generation": 2},
    "stable": True,
    "kernel_consistent": True,
    "effective": None,
    "correlation": {"state": "none", "label": "Sin revisión efectiva", "agent": "lab-agent"},
    "endpoints": {"host": "10.203.7.1", "allowed_port": 8443, "blocked_port": 9443},
    "servers": {"started": False, "ready": {"allowed": True, "blocked": True}},
    "probes": {},
    "counters_before": {},
    "counters_after": {},
    "counter_delta": {},
    "expected": {
        "allowed": {"action": "ALLOW", "rule_id": None, "installed": False},
        "blocked": {"action": "ALLOW", "rule_id": None, "installed": False},
    },
    "note": "Evidencia histórica del DOBLE del arnés T11.",
    "verdicts": [
        {
            "port": "blocked",
            "kind": "block",
            "verdict": "bloqueo no verificado",
            "verified": False,
            "rule_id": None,
            "missing": ["sin línea base previa con el destino alcanzable"],
        }
    ],
}


def install_verification_double(console: Any, mode_file: Path) -> None:
    """Sustituye ``verification_service.run`` por la evidencia del modo pedido (solo el arnés)."""

    def modes() -> set[str]:
        try:
            raw = mode_file.read_text(encoding="utf-8").strip()
        except OSError:
            return set()
        return {token.strip() for token in raw.split(",") if token.strip()}

    def fake_run(console_: Any) -> dict[str, Any]:
        mode = "ok"
        for token in modes():
            if token.startswith("verify:"):
                mode = token.split(":", 1)[1] or "ok"
        token = {"epoch": "e", "generation": 3}
        return console_.journal.save_evidence(verification_evidence(mode, token))

    verification_service.run = fake_run


def main(argv: list[str] | None = None) -> int:

    parser = argparse.ArgumentParser(prog="double_api", description=__doc__)
    parser.add_argument("--address", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8501)
    args = parser.parse_args(argv)

    import uvicorn

    config = ConsoleConfig.from_env()
    transport = DoubleTransport()
    console = Console(config, transport)
    # Evidencia histórica previa: el arnés necesita una que NO sea la vigente para probar la
    # distinción histórica/actual sin esperar a un segundo estado del helper.
    console.journal.save_evidence(dict(HISTORICAL))
    install_verification_double(console, transport.mode_file)
    # El agente de laboratorio que la consola acredita: el proceso que sirve esta API.
    process = agent_process(os.getpid())
    config.run_dir.mkdir(parents=True, exist_ok=True)
    (config.run_dir / "agent.json").write_text(
        '{"pid": %d, "starttime": %d}' % (process["pid"], process["starttime"]),
        encoding="utf-8",
    )
    dist = ROOT / "frontend" / "dist"
    app = create_app(
        ApiSettings.local(address=args.address, port=args.port),
        console=console,
        frontend_dist=dist if dist.is_dir() else None,
    )
    uvicorn.run(app, host=args.address, port=args.port, log_level="warning")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
