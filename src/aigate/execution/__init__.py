"""Identidad verificable del contexto de ejecución de un agente (E9, cgroups v2).

Un *contexto de ejecución* es una ejecución concreta de un agente conocido: un proceso
principal lanzado dentro de una unidad cgroup v2 transitoria del gestor de usuario de
systemd, que hereda su pertenencia al cgroup y su network namespace a todos sus
descendientes. Este paquete solo **acredita esa pertenencia**; no aísla red (eso es el
network namespace) ni atribuye conexiones individuales a procesos (AIGate v2, eBPF).

Interfaz pública mínima:

* :func:`aigate.execution.cgroup.detect` — ¿admite este entorno el mecanismo mínimo?
* :func:`aigate.execution.cgroup.scope_command` — argv para lanzar dentro del scope.
* :func:`aigate.execution.identity.build_record` — registro versionado de una ejecución.
* :func:`aigate.execution.identity.verify` — observación **actual** de un registro.

CLI: ``python -m aigate.execution {launch,verify,show,stop}``.
"""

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

__all__ = [
    "SCHEMA_VERSION",
    "STATUSES",
    "IdentityError",
    "Observation",
    "Support",
    "build_record",
    "detect",
    "load_record",
    "save_record",
    "scope_command",
    "unit_name",
    "verify",
]
