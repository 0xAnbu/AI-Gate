"""Identidad verificable del contexto de ejecución de un agente (demo de extremo a extremo).

Un *contexto de ejecución* es una ejecución concreta de un agente conocido: un proceso
principal lanzado dentro de un ámbito propio que hereda a todos sus descendientes. En Linux
ese ámbito es una unidad cgroup v2 transitoria del gestor de usuario de systemd (con su
network namespace); en Windows, un Job Object con nombre propio. Este paquete solo **acredita
la pertenencia**; no aísla red por sí mismo ni atribuye conexiones individuales a procesos
(AIGate v2).

Interfaz pública mínima:

* :func:`backend_support` — ¿admite esta plataforma el mecanismo mínimo?
* :data:`identity_backend` — módulo de registro de la plataforma actual, con el mismo
  contrato (``load_record``/``verify``/``summarize``/``build_record``/``save_record``) que
  :mod:`aigate.execution.identity` en Linux y :mod:`aigate.execution.winidentity` en Windows.
* :func:`aigate.execution.cgroup.scope_command` — argv para lanzar dentro del scope (Linux).
* :func:`aigate.execution.identity.build_record` — registro versionado de una ejecución.
* :func:`aigate.execution.identity.verify` — observación **actual** de un registro.

CLI: ``python -m aigate.execution {launch,verify,show,stop}``.
"""

from __future__ import annotations

from aigate.platform import WINDOWS

from . import identity
from .cgroup import Support, detect, scope_command, unit_name
from .identity import (
    SCHEMA_VERSION,
    STATUSES,
    IdentityError,
    Observation,
    build_record,
    load_record,
    save_record,
    verify,
)

if WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
    from . import winidentity

    identity_backend = winidentity
else:
    # Mismos objetos que el módulo de Linux: ni envoltorios ni copias del contrato.
    identity_backend = identity


def backend_support() -> Support:
    """Capacidad del backend de ejecución de la plataforma actual."""
    if WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        return winidentity.support()
    return detect()


__all__ = [
    "SCHEMA_VERSION",
    "STATUSES",
    "IdentityError",
    "Observation",
    "Support",
    "backend_support",
    "build_record",
    "detect",
    "identity_backend",
    "load_record",
    "save_record",
    "scope_command",
    "unit_name",
    "verify",
]
