"""Contexto de ejecución y precondiciones para mutar la red (demo de extremo a extremo).

Dos preguntas separadas, ninguna de las cuales muta nada:

* **contexto de ejecución** (:func:`execution_view`): qué se declaró al lanzar el agente, qué
  quedó registrado y qué se observa ahora. Sin observación actual no hay ``VERIFIED``; sin
  backend de ejecución el estado es ``UNSUPPORTED`` y el resto de la consola sigue igual.
* **precondiciones** (:func:`readiness`, :func:`blocking`, :data:`REQUIRED`): qué
  comprobaciones exige cada operación de red y cuáles fallan.
"""

from __future__ import annotations

import json
from typing import Any, Final

from aigate.enforcement import demo
from aigate.enforcement.client import agent_process
from aigate.enforcement.helper import HELPER_VERSION
from aigate.execution import IdentityError, backend_support, identity_backend

from ..config import ConsoleConfig

#: Backend de ejecución de la plataforma (``aigate.execution.backend_support``). Las pruebas
#: lo sustituyen por un ``Support`` sintético para fijar cada estado de la vista.
execution_support = backend_support


def agent_identity(lab: demo.LabConfig) -> dict[str, Any]:
    """The lab agent's ``{pid, starttime}`` from its info file, re-read from ``/proc``."""
    try:
        info = json.loads(lab.agent_info.read_text(encoding="utf-8"))
        pid, recorded = int(info["pid"]), int(info["starttime"])
    except (OSError, ValueError, KeyError, TypeError) as error:
        return {"ok": False, "problem": f"agente de laboratorio no disponible ({error})"}
    try:
        process = agent_process(pid)
    except (OSError, ValueError) as error:
        return {"ok": False, "problem": f"el proceso {pid} ya no existe ({error})"}
    if process["starttime"] != recorded:
        return {"ok": False, "problem": f"pid {pid} reutilizado: starttime distinto"}
    return {"ok": True, "process": process, "info": info}


def execution_view(cfg: ConsoleConfig) -> dict[str, Any]:
    """Identidad del contexto de ejecución: configurada, registrada y observada **ahora**.

    Solo lectura y sin privilegios: lee un registro 0600 escrito por el lanzador y vuelve
    a observar el contexto en vivo del agente. No consulta al helper ni muta nada.
    Distingue explícitamente lo declarado por la configuración (``agent``), lo registrado
    en el lanzamiento (``record``) y lo observado en este instante (``observation``): sin
    observación no hay ``VERIFIED``. Si la plataforma no ofrece backend de ejecución
    (cgroups v2 en Linux, Job Objects en Windows) se degrada a ``UNSUPPORTED`` y el resto
    de la consola sigue funcionando igual.
    """
    support = execution_support()
    path = cfg.execution
    view: dict[str, Any] = {
        "supported": support.ok,
        "support_reason": support.reason,
        "record_path": str(path),
        "status": "UNSUPPORTED" if not support.ok else "NOT_RUNNING",
        "reason": support.reason if not support.ok else "sin ejecución registrada",
        "record": None,
        "observation": None,
        "limitations": [],
    }
    if not path.is_file():
        return view
    try:
        record = identity_backend.load_record(path)
    except IdentityError as error:
        return view | {"status": "UNAVAILABLE", "reason": f"registro no válido: {error}"}
    view["record"] = record
    if not support.ok:
        return view | {
            "status": "STALE",
            "reason": (
                "backend de ejecución no disponible ahora "
                f"({support.reason}): vigencia no garantizable"
            ),
        }
    observation = identity_backend.verify(record)
    summary = identity_backend.summarize(record, observation)
    status = observation.status
    if status == "UNAVAILABLE":
        status = "STALE"  # la comprobación falla: lo registrado no se puede reafirmar
    return view | {
        "status": status,
        "reason": observation.reason,
        "observation": observation.as_dict(),
        "execution_id": record["execution_id"],
        "agent": record["agent"],
        "limitations": summary["limitations"],
    }


#: Recuperaciones del helper que impiden mutar salvo ``rebind`` (POLICY §10.7).
BLOCKING_RECOVERY: Final = frozenset({"netns_changed", "legacy_unbound", "foreign_table"})
#: Qué comprobaciones exige cada operación de red (G.1). ``restore_unverified`` no bloquea:
#: aplicar o retirar el filtro es precisamente cómo se resuelve.
REQUIRED: Final[dict[str, frozenset[str]]] = {
    "apply": frozenset(
        {
            "helper",
            "versión",
            "agente acreditado",
            "namespace",
            "recuperación",
            "pendiente",
            "revisión efectiva",
        }
    ),
    "rollback": frozenset(
        {"helper", "versión", "agente acreditado", "namespace", "recuperación", "pendiente"}
    ),
    "cleanup": frozenset({"helper", "versión", "namespace", "recuperación", "pendiente"}),
    "rebind": frozenset({"helper", "versión", "agente acreditado", "pendiente"}),
}


def readiness(status: dict[str, Any] | None, correlation: dict[str, Any]) -> list[dict]:
    """Comprobaciones previas a habilitar una operación de red (G.1), con su motivo visible."""
    response = (status or {}).get("response") or {}
    current = response.get("current") or {}
    recovery = current.get("recovery") or {}
    helper_detail = (
        (status or {}).get("error")
        or (response.get("error") or {}).get("message")
        or ("helper respondió" if response else "sin consultar")
    )
    checks = [
        ("helper", bool(response.get("ok")), helper_detail),
        (
            "versión",
            response.get("helper_version") == HELPER_VERSION,
            f"helper {response.get('helper_version')} / checkout {HELPER_VERSION}",
        ),
        (
            "agente acreditado",
            bool(response.get("scope_verified")),
            ((status or {}).get("identity") or {}).get("problem") or "proceso y namespace en vivo",
        ),
        (
            "namespace",
            bool((response.get("namespace") or {}).get("not_host")),
            (response.get("namespace") or {}).get("scope_id") or "sin ámbito fijado",
        ),
        (
            "recuperación",
            recovery.get("code") not in BLOCKING_RECOVERY,
            recovery.get("action") or recovery.get("code") or "sin recuperación bloqueante",
        ),
        ("pendiente", current.get("pending") is None, current.get("pending") or "sin pendiente"),
        (
            "kernel coherente",
            response.get("kernel_consistent") is True,
            response.get("problems")
            or recovery.get("code")
            or ("tabla del kernel = revisión efectiva" if response else "sin consultar"),
        ),
        (
            "revisión efectiva",
            correlation["state"] in ("none", "reconciled"),
            correlation["label"],
        ),
    ]
    return [{"check": c, "ok": ok, "detail": d} for c, ok, d in checks]


def blocking(checks: list[dict], kind: str) -> list[dict]:
    """Failed checks that ``kind`` requires (empty → the operation may be prepared)."""
    return [c for c in checks if c["check"] in REQUIRED[kind] and not c["ok"]]
