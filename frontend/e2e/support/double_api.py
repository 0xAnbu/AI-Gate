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


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="double_api", description=__doc__)
    parser.add_argument("--address", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8501)
    args = parser.parse_args(argv)

    import uvicorn

    config = ConsoleConfig.from_env()
    transport = DoubleTransport()
    console = Console(config, transport)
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
