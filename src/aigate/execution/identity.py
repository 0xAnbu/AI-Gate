"""Registro de identidad de una ejecución y observación **actual** de su validez.

Contrato (``schema_version: 1``), deliberadamente pequeño y versionable::

    {"schema_version": 1,
     "execution_id": "0123456789abcdef",
     "agent": {"name": "lab-agent", "provider": "lab", "route": "local"},
     "process": {"pid": 1234, "start_time_ticks": 987654},
     "cgroup": {"version": 2,
                "path": "/user.slice/…/aigate-<id>.scope",
                "identity": "unit:aigate-<id>.scope"},
     "network_namespace": {"name": "aigate-lab", "identity": "net:[4026532900]"},
     "verification": {"status": "VERIFIED", "observed_at": "2026-…Z",
                      "reason": "pid_scope_netns_verified"}}

Qué acredita y qué no:

* acredita, **en el momento observado**, que el PID indicado sigue siendo el mismo proceso
  (``start_time_ticks`` impide aceptar un PID reutilizado), que pertenece al cgroup del
  scope propio y que su network namespace es el registrado;
* no acredita identidad criptográfica del ejecutable, ni qué modelo usa, ni qué conexión
  concreta originó un flujo. ``agent.name``/``provider``/``route`` son configuración
  declarada por el servidor, no una medición.

La comprobación **siempre se repite**: un registro histórico nunca se presenta como
garantía permanente. Los procesos de vida corta que nacen y mueren entre dos observaciones
no se detectan; no se promete lo contrario.
"""

from __future__ import annotations

import json
import os
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final

from aigate.enforcement.scope import read_stat

from .cgroup import Support, authorized, detect, execution_id_of, real_uid, unit_name

SCHEMA_VERSION: Final = 1
STATUSES: Final[tuple[str, ...]] = (
    "VERIFIED",
    "NOT_RUNNING",
    "MISMATCH",
    "UNAVAILABLE",
    "STALE",
    "UNSUPPORTED",
)
#: Máximo de procesos enumerados por observación (una ejecución normal tiene unos pocos).
MAX_MEMBERS: Final = 512


class IdentityError(ValueError):
    """Registro ausente, ilegible o incoherente con el esquema."""


@dataclass(frozen=True)
class Observation:
    """Resultado de una observación, con su instante y el número de procesos vistos."""

    status: str
    reason: str
    observed_at: str
    cgroup_path: str | None = None
    namespace: str | None = None
    processes: int = 0
    members: tuple[dict[str, int], ...] = field(default_factory=tuple)

    def __post_init__(self) -> None:
        if self.status not in STATUSES:
            raise ValueError(f"estado desconocido {self.status!r}")

    @property
    def verified(self) -> bool:
        return self.status == "VERIFIED"

    def as_dict(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "reason": self.reason,
            "observed_at": self.observed_at,
            "cgroup_path": self.cgroup_path,
            "namespace": self.namespace,
            "processes": self.processes,
            "members": list(self.members),
        }


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def netns_identity(pid: int, proc: Path = Path("/proc")) -> str:
    """Identidad del network namespace de ``pid`` como ``net:[inode]`` (no el nombre)."""
    return f"net:[{os.stat(proc / str(pid) / 'ns' / 'net').st_ino}]"


def read_cgroup_path(pid: int, proc: Path = Path("/proc")) -> str | None:
    from .cgroup import parse_proc_cgroup

    try:
        return parse_proc_cgroup((proc / str(pid) / "cgroup").read_text())
    except OSError:
        return None


def members_of(
    path: str, proc: Path = Path("/proc"), limit: int = MAX_MEMBERS
) -> list[dict[str, int]]:
    """Procesos cuyo cgroup actual es exactamente ``path``, con su ``start_time_ticks``.

    Se lee ``/proc/<pid>/cgroup`` (mecanismo sin privilegios ni dependencia del gestor) en
    lugar de ``cgroup.procs``; las carreras son inevitables (un proceso puede salir entre la
    lectura del directorio y la de su cgroup) y se resuelven simplemente omitiéndolo.
    """
    out: list[dict[str, int]] = []
    try:
        entries = list(proc.iterdir())
    except OSError:
        return out
    for entry in entries:
        if not entry.name.isdigit():
            continue
        try:
            if read_cgroup_path(int(entry.name), proc) != path:
                continue
            _, starttime, _ = read_stat(int(entry.name), proc)
        except OSError, ValueError, IndexError:
            continue
        out.append({"pid": int(entry.name), "start_time_ticks": starttime})
        if len(out) >= limit:
            break
    return sorted(out, key=lambda m: m["pid"])


def build_record(
    *,
    execution_id: str,
    agent: dict[str, str],
    pid: int,
    start_time_ticks: int,
    cgroup_path: str,
    namespace_name: str,
    namespace_identity: str,
    status: str,
    reason: str,
    observed_at: str | None = None,
) -> dict[str, Any]:
    """Registro versionado; ``status``/``reason`` son la observación del lanzamiento."""
    if status not in STATUSES:
        raise IdentityError(f"estado desconocido {status!r}")
    if status == "VERIFIED":
        unit = unit_name(execution_id)
        if not authorized(cgroup_path, unit=unit, uid=real_uid()):
            raise IdentityError(f"{cgroup_path!r} no es el scope propio {unit}")
    return {
        "schema_version": SCHEMA_VERSION,
        "execution_id": execution_id,
        "agent": {k: str(agent.get(k, "")) for k in ("name", "provider", "route")},
        "process": {"pid": int(pid), "start_time_ticks": int(start_time_ticks)},
        "cgroup": {
            "version": 2,
            "path": cgroup_path,
            "identity": f"unit:{unit_name(execution_id)}",
        },
        "network_namespace": {"name": namespace_name, "identity": namespace_identity},
        "verification": {
            "status": status,
            "observed_at": observed_at or now_iso(),
            "reason": reason,
        },
    }


def load_record(path: Path) -> dict[str, Any]:
    """Lee y valida el esquema; cualquier desviación es :class:`IdentityError`."""
    try:
        record = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise IdentityError(f"registro ilegible {path}: {error}") from error
    if not isinstance(record, dict):
        raise IdentityError("el registro no es un objeto JSON")
    if record.get("schema_version") != SCHEMA_VERSION:
        raise IdentityError(f"schema_version {record.get('schema_version')!r} no soportada")
    try:
        execution_id = record["execution_id"]
        unit_name(execution_id)
        process = record["process"]
        int(process["pid"]), int(process["start_time_ticks"])
        cgroup = record["cgroup"]
        if int(cgroup["version"]) != 2 or not isinstance(cgroup["path"], str):
            raise KeyError("cgroup")
        if not isinstance(record["network_namespace"]["identity"], str):
            raise KeyError("network_namespace.identity")
        if record["verification"]["status"] not in STATUSES:
            raise KeyError("verification.status")
        if not isinstance(record["agent"], dict):
            raise KeyError("agent")
    except (KeyError, TypeError, ValueError) as error:
        raise IdentityError(f"registro incoherente: falta o no vale {error}") from error
    return record


def save_record(path: Path, record: dict[str, Any]) -> None:
    """Escritura atómica 0600: el registro no se comparte con otros usuarios del host."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd, tmp = tempfile.mkstemp(prefix=".execution.", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(record, stream, indent=2, sort_keys=True)
            stream.write("\n")
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def verify(
    record: dict[str, Any],
    *,
    support: Support | None = None,
    proc: Path = Path("/proc"),
    uid: int | None = None,
    observed_at: str | None = None,
) -> Observation:
    """Observa el registro **ahora**; nunca reutiliza el estado guardado."""
    stamp = observed_at or now_iso()
    support = detect() if support is None else support
    if not support.ok:
        return Observation("UNSUPPORTED", support.reason, stamp)
    uid = real_uid() if uid is None else uid
    execution_id = record["execution_id"]
    unit = unit_name(execution_id)
    pid = int(record["process"]["pid"])
    ticks = int(record["process"]["start_time_ticks"])
    recorded_path = record["cgroup"]["path"]
    recorded_netns = record["network_namespace"]["identity"]
    try:
        _, current_ticks, _ = read_stat(pid, proc)
    except FileNotFoundError:
        return Observation("NOT_RUNNING", f"el proceso {pid} ya no existe", stamp)
    except OSError as error:
        return Observation("UNAVAILABLE", f"sin acceso a /proc/{pid}: {error}", stamp)
    if current_ticks != ticks:
        return Observation(
            "MISMATCH",
            f"pid {pid} reutilizado: start_time {current_ticks} ≠ {ticks} registrado",
            stamp,
        )
    path = read_cgroup_path(pid, proc)
    if path is None:
        return Observation("UNAVAILABLE", f"/proc/{pid}/cgroup sin cgroup v2 legible", stamp)
    if path != recorded_path:
        return Observation(
            "MISMATCH", f"cgroup distinto del acreditado: {path}", stamp, cgroup_path=path
        )
    if execution_id_of(path) != execution_id or not authorized(path, unit=unit, uid=uid):
        return Observation(
            "MISMATCH", f"{path} no es el scope propio {unit}", stamp, cgroup_path=path
        )
    try:
        namespace = netns_identity(pid, proc)
    except OSError as error:
        return Observation("UNAVAILABLE", f"sin acceso a /proc/{pid}/ns/net: {error}", stamp)
    if namespace != recorded_netns:
        return Observation(
            "MISMATCH",
            f"network namespace distinto del registrado ({namespace} ≠ {recorded_netns})",
            stamp,
            cgroup_path=path,
            namespace=namespace,
        )
    members = members_of(path, proc)
    if not any(m["pid"] == pid for m in members):
        return Observation(
            "UNAVAILABLE",
            f"el proceso {pid} no figura entre los miembros observados de {path}",
            stamp,
            cgroup_path=path,
            namespace=namespace,
        )
    return Observation(
        "VERIFIED",
        "pid_scope_netns_verified",
        stamp,
        cgroup_path=path,
        namespace=namespace,
        processes=len(members),
        members=tuple(members),
    )


def summarize(record: dict[str, Any], observation: Observation) -> dict[str, Any]:
    """Vista para consola/CLI: configuración declarada, observación actual, limitaciones."""
    unit = record["cgroup"]["identity"].split(":", 1)[-1]
    return {
        "execution_id": record["execution_id"],
        "agent": record["agent"],
        "unit": unit,
        "recorded": record["verification"],
        "cgroup": record["cgroup"],
        "network_namespace": record["network_namespace"],
        "process": record["process"],
        "observation": observation.as_dict(),
        "limitations": [
            "acredita pertenencia del proceso principal y sus descendientes al scope; no "
            "identifica el ejecutable ni el modelo usado",
            "no atribuye flujos de Zeek ni conexiones individuales a un proceso (AIGate v2)",
            "los procesos de vida corta entre dos observaciones no se detectan",
        ],
    }
