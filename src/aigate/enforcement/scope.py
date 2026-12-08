"""Acreditación en vivo del ámbito ``agent:<nombre>`` (solo biblioteca estándar).

El ámbito se acredita con hechos del kernel, nunca con un nombre aislado:

1. El namespace de red configurado para el agente (ruta fijada por el operador en la
   configuración privilegiada) se abre y se fija por **descriptor**; su identidad es
   ``(st_dev, st_ino)``. Debe ser distinto del namespace del host.
2. El proceso del agente se identifica por ``pid`` **y** ``starttime`` (campo 22 de
   ``/proc/<pid>/stat``), se fija con un ``pidfd`` y debe tener el uid esperado y su
   ``/proc/<pid>/ns/net`` igual al namespace fijado.
3. Se enumeran todos los procesos de ese namespace: comparten el filtro. Los
   descendientes del agente se marcan como tales.

Tras aplicar, :func:`recheck` comprueba que el proceso sigue siendo el mismo (pidfd vivo y
mismo ``starttime``), que sigue en el namespace fijado y que la ruta configurada todavía
apunta a ese namespace. Así se detectan reutilización de PID y sustitución del namespace
entre validar y aplicar.
"""

from __future__ import annotations

import os
import select
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from aigate import platform


class ScopeError(RuntimeError):
    """El ámbito no se puede acreditar; ``code`` lo identifica para la consola."""

    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


def _identity(stat_result: os.stat_result) -> tuple[int, int]:
    return stat_result.st_dev, stat_result.st_ino


def read_stat(pid: int, proc: Path) -> tuple[int, int, str]:
    """(ppid, starttime, comm) from /proc/<pid>/stat; comm may contain spaces/parens."""
    raw = (proc / str(pid) / "stat").read_text()
    comm = raw[raw.index("(") + 1 : raw.rindex(")")]
    fields = raw[raw.rindex(")") + 2 :].split()
    return int(fields[1]), int(fields[19]), comm


def read_uid(pid: int, proc: Path) -> int:
    for line in (proc / str(pid) / "status").read_text().splitlines():
        if line.startswith("Uid:"):
            return int(line.split()[1])
    raise ScopeError("agent_unreadable", f"pid {pid}: sin Uid en status")


def starttime_of(pid: int, proc: Path = Path("/proc")) -> int:
    """Public helper for the unprivileged client: starttime of one of the user's processes."""
    if proc == Path("/proc"):
        return platform.process_start_time(pid)
    return read_stat(pid, proc)[1]


@dataclass
class PinnedScope:
    agent: str
    netns_path: str
    netns_fd: int
    netns_id: tuple[int, int]
    host_id: tuple[int, int]
    pid: int
    starttime: int
    uid: int
    pidfd: int
    members: list[dict[str, Any]] = field(default_factory=list)
    verified_at: float = 0.0

    @property
    def id(self) -> str:
        """Identidad del ámbito, comparable con ``binding.netns_id``."""
        return f"{self.netns_id[0]}:{self.netns_id[1]}"

    def close(self) -> None:
        for fd in (self.netns_fd, self.pidfd):
            try:
                os.close(fd)
            except OSError:
                pass

    def evidence(self) -> dict[str, Any]:
        descendants = [m for m in self.members if m["descendant"]]
        return {
            "agent": self.agent,
            "provenance": "verified",
            "verified_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(self.verified_at)),
            "netns_path": self.netns_path,
            "netns_id": f"{self.netns_id[0]}:{self.netns_id[1]}",
            "host_netns_id": f"{self.host_id[0]}:{self.host_id[1]}",
            "agent_process": {"pid": self.pid, "starttime": self.starttime, "uid": self.uid},
            "descendants": descendants,
            "sharing_filter": self.members,
            "meaning": "todos los procesos de este namespace comparten el filtro, sean o no "
            "descendientes del agente; procesos fuera del namespace no quedan afectados",
        }


def open_netns(path: str) -> tuple[int, tuple[int, int]]:
    try:
        fd = os.open(path, os.O_RDONLY | os.O_CLOEXEC)
    except OSError as error:
        raise ScopeError(
            "netns_missing", f"no se puede abrir el namespace {path}: {error}"
        ) from error
    return fd, _identity(os.fstat(fd))


def namespace_members(
    netns_id: tuple[int, int], agent_pid: int, proc: Path
) -> list[dict[str, Any]]:
    """All processes whose network namespace is ``netns_id``, with descendant flag."""
    parents: dict[int, int] = {}
    inside: dict[int, dict[str, Any]] = {}
    for entry in proc.iterdir():
        if not entry.name.isdigit():
            continue
        pid = int(entry.name)
        try:
            ppid, _, comm = read_stat(pid, proc)
            parents[pid] = ppid
            if _identity(os.stat(entry / "ns" / "net")) == netns_id:
                inside[pid] = {"pid": pid, "ppid": ppid, "comm": comm, "uid": read_uid(pid, proc)}
        except OSError, ValueError:
            continue  # proceso terminado o inaccesible durante el recorrido

    def descends(pid: int) -> bool:
        seen = set()
        while pid not in (0, 1) and pid not in seen:
            seen.add(pid)
            pid = parents.get(pid, 0)
            if pid == agent_pid:
                return True
        return False

    return [
        {**info, "descendant": descends(pid), "agent": pid == agent_pid}
        for pid, info in sorted(inside.items())
    ]


def accredit(
    agent: str,
    agent_config: dict[str, Any],
    host_netns_path: str,
    pid: Any,
    starttime: Any,
    proc: Path = Path("/proc"),
) -> PinnedScope:
    """Pin namespace and process, and verify they belong together. Raises ScopeError."""
    if isinstance(pid, bool) or not isinstance(pid, int) or pid <= 1:
        raise ScopeError("invalid_agent_process", f"pid inválido {pid!r}")
    if isinstance(starttime, bool) or not isinstance(starttime, int) or starttime < 0:
        raise ScopeError("invalid_agent_process", f"starttime inválido {starttime!r}")
    netns_fd, netns_id = open_netns(agent_config["netns_path"])
    pidfd = -1
    try:
        host_id = _identity(os.stat(host_netns_path))
        if netns_id == host_id:
            raise ScopeError("host_netns", "el namespace del agente es el del host: rechazado")
        try:
            pidfd = os.pidfd_open(pid)
        except OSError as error:
            raise ScopeError("agent_not_running", f"pid {pid} no existe: {error}") from error
        try:
            _, actual_start, _ = read_stat(pid, proc)
            uid = read_uid(pid, proc)
            agent_ns = _identity(os.stat(proc / str(pid) / "ns" / "net"))
        except OSError as error:
            raise ScopeError("agent_not_running", f"pid {pid}: {error}") from error
        if actual_start != starttime:
            raise ScopeError(
                "agent_identity",
                f"pid {pid} tiene starttime {actual_start} ≠ {starttime}: "
                "otro proceso (PID reutilizado)",
            )
        if uid != agent_config["uid"]:
            raise ScopeError(
                "agent_identity", f"pid {pid} pertenece al uid {uid}, no al del agente"
            )
        if agent_ns != netns_id:
            raise ScopeError(
                "agent_outside_netns",
                f"pid {pid} no está en el namespace de {agent} ({agent_config['netns_path']})",
            )
        members = namespace_members(netns_id, pid, proc)
        return PinnedScope(
            agent=agent,
            netns_path=agent_config["netns_path"],
            netns_fd=netns_fd,
            netns_id=netns_id,
            host_id=host_id,
            pid=pid,
            starttime=starttime,
            uid=uid,
            pidfd=pidfd,
            members=members,
            verified_at=time.time(),
        )
    except BaseException:
        os.close(netns_fd)
        if pidfd >= 0:
            os.close(pidfd)
        raise


def recheck(scope: PinnedScope, proc: Path = Path("/proc")) -> list[str]:
    """Problems if process or namespace changed since :func:`accredit`; empty = same."""
    problems = []
    if select.select([scope.pidfd], [], [], 0)[0]:
        problems.append(f"el proceso {scope.pid} del agente terminó")
    else:
        try:
            if read_stat(scope.pid, proc)[1] != scope.starttime:
                problems.append(f"pid {scope.pid} reutilizado")
            if _identity(os.stat(proc / str(scope.pid) / "ns" / "net")) != scope.netns_id:
                problems.append(f"pid {scope.pid} cambió de namespace")
        except OSError as error:
            problems.append(f"pid {scope.pid}: {error}")
    try:
        if _identity(os.stat(scope.netns_path)) != scope.netns_id:
            problems.append(f"{scope.netns_path} apunta ahora a otro namespace")
    except OSError as error:
        problems.append(f"{scope.netns_path}: {error}")
    return problems
