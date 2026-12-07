"""Registro de identidad de una ejecución en Windows y observación **actual** de su validez.

Mismo contrato que :mod:`aigate.execution.identity` (registro v1 de Linux) con el mecanismo
de Windows, que es un **Job Object** con nombre propio por ejecución
(``Local\\aigate-<id>``) en lugar de un scope cgroup v2::

    {"format": "aigate.execution/windows-job/1",
     "execution_id": "0123456789abcdef",
     "created_at": "2026-12-07T16:43:57Z",
     "status": "ACTIVE",
     "reason": "pid_creation_job_sid_verified",
     "agent": {"name": "lab-agent", "provider": "lab", "route": "local"},
     "command": "C:\\\\Program Files\\\\aigate\\\\agent.exe",
     "job": "Local\\\\aigate-0123456789abcdef",
     "sid": "sid:S-1-5-21-1004336348-1177238915-682003330-1003",
     "pid": 4242,
     "starttime": 133456789012345678,
     "members": [4242, 4243],
     "limitations": ["…"]}

Qué acredita y qué no:

* acredita, **en el momento observado**, que el PID registrado sigue siendo el mismo proceso
  (``starttime`` es el ``FILETIME`` de creación, que impide aceptar un PID reutilizado), que
  sigue perteneciendo al job de esa ejecución (``IsProcessInJob``) y que su token lleva el
  SID del ámbito (la cuenta dedicada del agente, si se lanzó con
  :func:`aigate.platform.winjob.launch_as`);
* no acredita identidad criptográfica del ejecutable, ni qué modelo usa, ni qué conexión
  concreta originó un flujo. ``agent.*`` es configuración declarada por el servidor, no una
  medición;
* ``command`` guarda **solo el ejecutable** (``argv[0]``): los argumentos, el entorno y las
  credenciales no se persisten, igual que en el registro de Linux.

La comprobación **siempre se repite**: un registro histórico nunca se presenta como garantía
permanente. Sin kernel de Windows que observar (Linux, o adaptador no inyectado) la
observación es ``UNAVAILABLE`` con su motivo, nunca una excepción: mostrar un registro ajeno
es legítimo, acreditarlo no.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final

from aigate.platform import WINDOWS, process_start_time, winjob

from .cgroup import Support
from .identity import MAX_MEMBERS, IdentityError, now_iso
from .identity import save_record as _atomic_write

#: Identifica el formato y el mecanismo; un registro de Linux declara ``schema_version``.
FORMAT: Final = "aigate.execution/windows-job/1"
STATUSES: Final[tuple[str, ...]] = ("ACTIVE", "STALE", "NOT_RUNNING", "UNAVAILABLE")
#: Claves exactas del registro, en el orden en que se documentan.
RECORD_KEYS: Final[tuple[str, ...]] = (
    "format",
    "execution_id",
    "created_at",
    "status",
    "reason",
    "agent",
    "command",
    "job",
    "sid",
    "pid",
    "starttime",
    "members",
    "limitations",
)
#: Prefijo del SID del ámbito: ``sid:<S-1-5-…>`` distingue un SID de un nombre de cuenta.
SID_PREFIX: Final = "sid:"
LIMITATIONS: Final[tuple[str, ...]] = (
    "acredita que el proceso principal sigue siendo el mismo, que pertenece al job de esa "
    "ejecución y que su token lleva el SID del ámbito; no identifica el ejecutable ni el "
    "modelo usado",
    "un proceso del job puede escapar si el job concede breakaway o si Windows aplica "
    "silent breakaway; lo detecta la observación de la pertenencia, no el registro",
    "no atribuye flujos de Zeek ni conexiones individuales a un proceso (AIGate v2)",
    "los procesos de vida corta entre dos observaciones no se detectan",
)
#: ``Support`` describe la capacidad del backend con los campos del contrato Linux. En Windows
#: no hay versión de cgroup (``version`` no aplica, por eso es 0) y los tres booleanos
#: significan «un job propio por ejecución», «el lanzador puede crear jobs» y «API presente».
WIN_SUPPORT: Final = Support(
    version=0,
    unified=True,
    user_manager=True,
    systemd_run=True,
    reason="Job Objects: un job con nombre propio por ejecución",
)
UNSUPPORTED_REASON: Final = "Job Objects requiere Windows: no hay kernel que observar"


@dataclass(frozen=True)
class Observation:
    """Resultado de una observación, con su instante y los procesos vistos."""

    status: str
    reason: str
    observed_at: str
    job: str | None = None
    sid: str | None = None
    processes: int = 0
    members: tuple[int, ...] = field(default_factory=tuple)

    def __post_init__(self) -> None:
        if self.status not in STATUSES:
            raise ValueError(f"estado desconocido {self.status!r}")

    @property
    def verified(self) -> bool:
        return self.status == "ACTIVE"

    def as_dict(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "reason": self.reason,
            "observed_at": self.observed_at,
            "job": self.job,
            "sid": self.sid,
            "processes": self.processes,
            "members": list(self.members),
        }


def support() -> Support:
    """Capacidad del backend Job Objects en este intérprete (sin construir nada en Linux)."""
    if not winjob.available():
        return Support(0, False, False, False, UNSUPPORTED_REASON)
    return WIN_SUPPORT


def scope_sid(pid: int) -> str:
    """SID del token de ``pid`` como ``sid:S-1-5-…``: identidad del ámbito en Windows."""
    if not WINDOWS:
        raise winjob.JobError(UNSUPPORTED_REASON)
    from aigate.platform import winproc

    return f"{SID_PREFIX}{winproc.process_sid(pid)}"


def members_of(
    job: int, limit: int = MAX_MEMBERS, *, api: winjob.JobApi | None = None
) -> list[int]:
    """Pids del job, ordenados y como máximo ``limit``.

    Solo se guardan los pid: el instante de creación del proceso principal basta para
    identificar la ejecución, y pedirlo para cada descendiente multiplicaría las lecturas del
    kernel sin aportar nada a la acreditación.
    """
    if limit <= 0:
        return []
    return sorted(winjob.members(job, api=api))[:limit]


def build_record(
    *,
    execution_id: str,
    agent: dict[str, str],
    command: str,
    sid: str,
    pid: int,
    starttime: int,
    members: Sequence[int],
    status: str,
    reason: str,
    created_at: str | None = None,
) -> dict[str, Any]:
    """Registro versionado; ``status``/``reason`` son la observación del lanzamiento."""
    if status not in STATUSES:
        raise IdentityError(f"estado desconocido {status!r}")
    try:
        job = winjob.job_name(execution_id)
    except ValueError as error:
        raise IdentityError(str(error)) from error
    record = {
        "format": FORMAT,
        "execution_id": execution_id,
        "created_at": created_at or now_iso(),
        "status": status,
        "reason": reason,
        "agent": {key: str(agent.get(key, "")) for key in ("name", "provider", "route")},
        "command": str(command),
        "job": job,
        "sid": str(sid),
        "pid": int(pid),
        "starttime": int(starttime),
        "members": sorted({int(member) for member in members}),
        "limitations": list(LIMITATIONS),
    }
    _validate(record)
    return record


def _validate(record: Any) -> None:
    """Esquema completo; cualquier desviación es :class:`IdentityError`."""
    if not isinstance(record, dict):
        raise IdentityError("el registro no es un objeto JSON")
    if record.get("format") != FORMAT:
        raise IdentityError(f"format {record.get('format')!r} no soportado")
    missing = [key for key in RECORD_KEYS if key not in record]
    if missing:
        raise IdentityError(f"registro incoherente: faltan {', '.join(missing)}")
    if record["status"] not in STATUSES:
        raise IdentityError(f"estado desconocido {record['status']!r}")
    try:
        owner = winjob.job_name(record["execution_id"])
    except (TypeError, ValueError) as error:
        raise IdentityError(f"execution_id inválido: {error}") from error
    if record["job"] != owner:
        raise IdentityError(f"el job {record['job']!r} no deriva de la ejecución registrada")
    sid = record["sid"]
    if not isinstance(sid, str) or not sid.startswith(SID_PREFIX) or len(sid) == len(SID_PREFIX):
        raise IdentityError(f"sid no válido {sid!r}")
    if not isinstance(record["agent"], dict):
        raise IdentityError("agent debe ser un objeto")
    for key in ("command", "created_at", "reason"):
        if not isinstance(record[key], str):
            raise IdentityError(f"{key} debe ser una cadena")
    members = record["members"]
    if not isinstance(members, list) or not all(type(m) is int and m > 0 for m in members):
        raise IdentityError("members debe ser una lista de pids")
    limitations = record["limitations"]
    if not isinstance(limitations, list) or not all(isinstance(x, str) for x in limitations):
        raise IdentityError("limitations debe ser una lista de cadenas")
    try:
        pid, starttime = int(record["pid"]), int(record["starttime"])
    except (TypeError, ValueError) as error:
        raise IdentityError(f"pid/starttime no válidos: {error}") from error
    if pid <= 0 or starttime <= 0:
        raise IdentityError("pid/starttime deben ser positivos")


def load_record(path: Path) -> dict[str, Any]:
    """Lee y valida el esquema; cualquier desviación es :class:`IdentityError`."""
    try:
        record = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise IdentityError(f"registro ilegible {path}: {error}") from error
    _validate(record)
    return record


def save_record(path: Path, record: dict[str, Any]) -> None:
    """Escritura atómica 0600 (la misma primitiva que el registro de Linux)."""
    _validate(record)
    _atomic_write(path, record)


def verify(
    record: dict[str, Any],
    *,
    support: Support | None = None,
    api: winjob.JobApi | None = None,
    start_time: Callable[[int], int] | None = None,
    sid_of: Callable[[int], str] | None = None,
    observed_at: str | None = None,
) -> Observation:
    """Observa el registro **ahora**; nunca reutiliza el estado guardado.

    ``support`` permite a la consola pasar la capacidad que ya calculó (mismo contrato que
    :func:`aigate.execution.identity.verify`): si no la hay, la observación es ``UNAVAILABLE``
    con su motivo en lugar de intentar leer un kernel que no está.
    """
    stamp = observed_at or now_iso()
    name, scope = str(record["job"]), str(record["sid"])
    pid, created = int(record["pid"]), int(record["starttime"])
    if support is not None and not support.ok:
        return Observation("UNAVAILABLE", support.reason, stamp, job=name, sid=scope)
    if api is None and not winjob.available():
        return Observation("UNAVAILABLE", UNSUPPORTED_REASON, stamp, job=name, sid=scope)
    clock = start_time or process_start_time
    read_sid = sid_of or scope_sid
    try:
        job = winjob.open_job(name, api=api)
    except (winjob.JobError, ValueError) as error:
        return Observation(
            "UNAVAILABLE", f"el job {name!r} ya no existe ({error})", stamp, job=name, sid=scope
        )
    try:
        try:
            current = int(clock(pid))
        except FileNotFoundError:
            return Observation(
                "NOT_RUNNING", f"el proceso {pid} ya no existe", stamp, job=name, sid=scope
            )
        except OSError as error:
            # En Windows la lectura falla igual si el proceso murió o si no hay acceso al
            # token; el job sigue existiendo, así que se distingue por sus miembros vivos.
            try:
                alive = members_of(job, api=api)
            except winjob.JobError:
                alive = []
            if alive:
                return Observation(
                    "UNAVAILABLE",
                    f"sin acceso al proceso {pid}: {error}",
                    stamp,
                    job=name,
                    sid=scope,
                    processes=len(alive),
                    members=tuple(alive),
                )
            return Observation(
                "NOT_RUNNING",
                f"el proceso {pid} ya no existe y el job {name} no tiene miembros",
                stamp,
                job=name,
                sid=scope,
            )
        if current != created:
            return Observation(
                "STALE",
                f"pid {pid} reutilizado: creación {current} ≠ {created} registrada",
                stamp,
                job=name,
                sid=scope,
            )
        try:
            inside = winjob.contains(job, pid, api=api)
            observed = members_of(job, api=api)
        except winjob.JobError as error:
            return Observation(
                "UNAVAILABLE",
                f"no se puede consultar {name!r}: {error}",
                stamp,
                job=name,
                sid=scope,
            )
        if not inside:
            return Observation(
                "STALE",
                f"el proceso {pid} ya no pertenece al job {name}",
                stamp,
                job=name,
                sid=scope,
                processes=len(observed),
                members=tuple(observed),
            )
        try:
            current_sid = read_sid(pid)
        except (OSError, winjob.JobError) as error:
            return Observation(
                "UNAVAILABLE",
                f"sin acceso al token del proceso {pid}: {error}",
                stamp,
                job=name,
                sid=scope,
                processes=len(observed),
                members=tuple(observed),
            )
        if current_sid != scope:
            return Observation(
                "STALE",
                f"el proceso corre con {current_sid}, no con el SID registrado {scope}",
                stamp,
                job=name,
                sid=current_sid,
                processes=len(observed),
                members=tuple(observed),
            )
        return Observation(
            "ACTIVE",
            "pid_creation_job_sid_verified",
            stamp,
            job=name,
            sid=scope,
            processes=len(observed),
            members=tuple(observed),
        )
    finally:
        try:
            winjob.close(job, api=api)
        except winjob.JobError:  # el handle ya no es utilizable: nada que cerrar
            pass


def summarize(record: dict[str, Any], observation: Observation) -> dict[str, Any]:
    """Vista para consola/CLI: configuración declarada, observación actual, limitaciones."""
    return {
        "format": record["format"],
        "execution_id": record["execution_id"],
        "agent": record["agent"],
        "command": record["command"],
        "job": record["job"],
        "sid": record["sid"],
        "process": {"pid": record["pid"], "starttime": record["starttime"]},
        "recorded": {
            "status": record["status"],
            "reason": record["reason"],
            "created_at": record["created_at"],
        },
        "observation": observation.as_dict(),
        "limitations": record["limitations"],
    }
