"""Laboratorio de red E7 (namespace, veth, fixture) e identidad de ejecución (cgroups v2).

El laboratorio lo sigue creando ``scripts/lab_setup.sh`` y la identidad de ejecución el módulo
``aigate.execution``; el orquestador solo comprueba, reutiliza y desmonta. Nada de aquí aplica
reglas: la tabla efectiva la decide el helper a partir de una revisión guardada.

Tres confusiones que este módulo evita a propósito:

* **namespace existente ≠ namespace acreditado** — la identidad se compara por ``dev:ino`` del
  inodo, no por el nombre de la ruta;
* **proceso vivo ≠ proceso del laboratorio** — se comprueba a qué namespace pertenece cada PID;
* **cgroup ≠ frontera de enforcement** — cgroups da identidad del grupo de procesos; el perímetro
  sigue siendo el namespace y nftables (D-063).
"""

from __future__ import annotations

import json
import os
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import paths, proc
from .runtime import AdminError, Instance

#: Testigo de propiedad del namespace: `lab_setup.sh down` solo borra lo que lo contienen.
WITNESS_TABLE = "inet lab_foreign"
WITNESS_MARK = "regla ajena de laboratorio: AIGate no debe tocarla"


@dataclass(frozen=True)
class Namespace:
    present: bool
    identity: str | None
    members: tuple[int, ...]
    witness: bool
    veth_host: str | None
    #: ¿Se pudo leer la tabla testigo? Sin privilegios no se puede entrar en el namespace, y eso
    #: no es lo mismo que «no tiene testigo»: no se confunde «no verificable» con «ajeno».
    checked: bool = True

    @property
    def owned(self) -> bool:
        return self.present and self.witness


def _run(argv: list[str], timeout: int = 60) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        argv,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
        stdin=subprocess.DEVNULL,
    )


def namespace() -> Namespace:
    """Foto del namespace del laboratorio leída del kernel."""
    identity = proc.netns_identity(paths.NETNS)
    if identity is None:
        return Namespace(False, None, (), False, None)
    members: list[int] = []
    listed = _run(["ip", "netns", "pids", paths.NETNS])
    if listed.returncode == 0:
        members = [int(item) for item in listed.stdout.split() if item.isdigit()]
    witness = _run(
        ["ip", "netns", "exec", paths.NETNS, "nft", "-s", "list", "table", *WITNESS_TABLE.split()]
    )
    checked = witness.returncode == 0
    witness_ok = checked and WITNESS_MARK in witness.stdout
    veth = _run(["ip", "-d", "link", "show", paths.VETH_HOST])
    veth_text = veth.stdout.strip() if veth.returncode == 0 else None
    return Namespace(True, identity, tuple(members), witness_ok, veth_text, checked)


def veth_counterpart() -> str | None:
    """Índice de la interfaz del namespace emparejada con la del host (o ``None``)."""
    peer = _run(["ip", "-d", "link", "show", paths.VETH_NS])
    if peer.returncode == 0 and peer.stdout.strip():
        return "host"
    inside = _run(["ip", "netns", "exec", paths.NETNS, "ip", "-d", "link", "show", paths.VETH_NS])
    if inside.returncode == 0 and paths.VETH_NS in inside.stdout:
        return "namespace"
    return None


def members_detail() -> list[dict[str, Any]]:
    """Procesos que comparten el perímetro, con su uid y su línea de órdenes."""
    out: list[dict[str, Any]] = []
    for pid in namespace().members:
        try:
            uid = os.stat(f"/proc/{pid}").st_uid
        except OSError:
            continue
        out.append({"pid": pid, "uid": uid, "cmdline": proc.cmdline(pid)})
    return out


def agent_info(uid: int) -> dict[str, Any] | None:
    """Registro del FIXTURE del agente (``/run/user/<uid>/aigate-e7/agent.json``)."""
    path = Path(f"/run/user/{uid}/aigate-e7/agent.json")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except OSError, json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None


def agent_alive(info: dict[str, Any] | None) -> bool:
    if not info:
        return False
    try:
        pid = int(info["pid"])
        expected = int(info["starttime"])
    except KeyError, TypeError, ValueError:
        return False
    return proc.alive(pid, expected)


@dataclass(frozen=True)
class Egress:
    """Alcance real de la salida del perímetro (D-085)."""

    default_route: bool
    forwarding: bool
    nat: bool
    dns: tuple[str, ...]
    ping_group_range: str

    @property
    def state(self) -> str:
        return egress_state(self.default_route, self.forwarding, self.nat, bool(self.dns))[0]

    @property
    def detail(self) -> str:
        return egress_state(self.default_route, self.forwarding, self.nat, bool(self.dns))[1]


def egress_state(default_route: bool, forwarding: bool, nat: bool, dns: bool) -> tuple[str, str]:
    """Estado del egreso a partir de sus cuatro piezas, sin tocar el kernel (testeable).

    ``INTERNET`` solo si están las cuatro: ruta, forwarding, NAT y DNS. Con la ruta pero sin
    alguna pieza el diagnóstico es ``WARNING`` (hay perímetro, pero no sale nada); sin ruta,
    ``LAB_ONLY``.
    """
    if not default_route:
        return "LAB_ONLY", "solo el enlace local al host (sin ruta por defecto)"
    missing = [
        name
        for name, present in (("forwarding", forwarding), ("NAT", nat), ("DNS", dns))
        if not present
    ]
    if missing:
        return "WARNING", "ruta por defecto sin " + ", ".join(missing) + ": el tráfico no sale"
    return "INTERNET", f"salida a Internet con NAT y DNS (inet {paths.EGRESS_TABLE})"


def egress() -> Egress:
    """Foto del egreso: ruta del namespace, forwarding y NAT del host, DNS e ICMP."""
    route = _run(["ip", "netns", "exec", paths.NETNS, "ip", "route"])
    default_route = route.returncode == 0 and any(
        line.startswith("default") for line in route.stdout.splitlines()
    )
    try:
        forwarding = Path("/proc/sys/net/ipv4/ip_forward").read_text().strip() == "1"
    except OSError:
        forwarding = False
    table = _run(["nft", "list", "table", "inet", paths.EGRESS_TABLE])
    nat = table.returncode == 0 and paths.EGRESS_MARK in table.stdout
    dns = _nameservers()
    ping = _run(["ip", "netns", "exec", paths.NETNS, "sysctl", "-n", "net.ipv4.ping_group_range"])
    return Egress(
        default_route=default_route,
        forwarding=forwarding,
        nat=nat,
        dns=dns,
        ping_group_range=(ping.stdout.strip() if ping.returncode == 0 else ""),
    )


def _nameservers() -> tuple[str, ...]:
    path = paths.NETNS_CONF / paths.NETNS / "resolv.conf"
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return ()
    return tuple(
        line.split()[1]
        for line in lines
        if line.startswith("nameserver ") and len(line.split()) > 1
    )


def icmp_probe(instance: Instance) -> tuple[bool, str]:
    """¿Puede el usuario del agente hacer ping sin privilegios? Sonda real, corta y local."""
    import shutil

    ping = shutil.which("ping")
    if ping is None:
        return False, "no hay 'ping' en el sistema"
    argv = ["ip", "netns", "exec", paths.NETNS]
    argv += proc.drop_privileges(instance.authorized_uid, _gid(instance.authorized_user))
    argv += [ping, "-c", "1", "-W", "1", paths.LAB_HOST_IP]
    result = _run(argv, timeout=10)
    if result.returncode == 0:
        return True, "ICMP sin privilegios (ping_group_range del namespace)"
    detail = ((result.stderr or "") + (result.stdout or "")).strip().splitlines()
    return False, (detail[-1] if detail else "ping falló")


def membership_matches(uid: int, info: dict[str, Any] | None) -> bool:
    """¿El proceso del fixture está realmente en el namespace del laboratorio?"""
    identity = proc.netns_identity(paths.NETNS)
    if identity is None or not info:
        return False
    try:
        pid = int(info["pid"])
    except KeyError, TypeError, ValueError:
        return False
    return proc.process_netns_identity(pid) == identity


def up(release: Path, user: str, timeout: int = 300) -> subprocess.CompletedProcess[str]:
    script = release / paths.LAB_SETUP
    if not script.is_file():
        raise AdminError(f"no existe {script} en la revisión instalada")
    return _run(["bash", str(script), "up", "--user", user], timeout=timeout)


def down(release: Path, user: str, timeout: int = 300) -> subprocess.CompletedProcess[str]:
    script = release / paths.LAB_SETUP
    if not script.is_file():
        raise AdminError(f"no existe {script} en la revisión instalada")
    return _run(["bash", str(script), "down", "--user", user], timeout=timeout)


def ensure(release: Path, instance: Instance) -> str:
    """Crea el laboratorio si falta y reutiliza el que ya existe. Devuelve qué se hizo."""
    current = namespace()
    if current.present:
        if not current.checked:
            raise AdminError(
                f"hay un namespace {paths.NETNS} y no se puede acreditar su propiedad",
                action="la comprobación necesita root real: ejecuta el comando con sudo",
            )
        if not current.owned:
            raise AdminError(
                f"existe un namespace {paths.NETNS} sin la tabla testigo del laboratorio",
                action="no se borra: identifícalo con 'ip netns pids "
                f"{paths.NETNS}' y retíralo a mano si es tuyo",
            )
        return "reutilizado"
    result = up(release, instance.authorized_user)
    if result.returncode != 0:
        detail = ((result.stderr or "") + (result.stdout or "")).strip().splitlines()
        raise AdminError(
            f"no se pudo preparar el laboratorio (código {result.returncode})"
            + (f": {detail[-1]}" if detail else ""),
            action="comprueba que /run/user/<uid> existe (sesión iniciada) y que nft está",
        )
    fresh = namespace()
    if not fresh.present:
        raise AdminError(f"el laboratorio no existe después de crearlo ({paths.NETNS})")
    return "creado"


def teardown(release: Path, instance: Instance) -> str:
    """Desmonta el laboratorio propio. Idempotente y sin tocar nada ajeno."""
    current = namespace()
    if not current.present:
        return "no existía"
    result = down(release, instance.authorized_user)
    if result.returncode != 0:
        detail = ((result.stderr or "") + (result.stdout or "")).strip().splitlines()
        raise AdminError(
            f"no se pudo retirar el laboratorio (código {result.returncode})"
            + (f": {detail[-1]}" if detail else ""),
            action=f"revisa 'ip netns pids {paths.NETNS}' y el estado real con status",
        )
    return "retirado"


# --- identidad de ejecución (cgroups v2, D-062) ---------------------------------------------


def execution_verify(instance: Instance) -> tuple[int, str]:
    """``aigate.execution verify`` como el usuario: 0 acreditado, 1 no, 2 registro, 3 nada."""
    result = proc.run_as_user(
        instance.authorized_uid,
        _gid(instance.authorized_user),
        instance.authorized_user,
        [
            str(instance.workspace / ".venv" / "bin" / "python"),
            "-m",
            "aigate.execution",
            "verify",
            "--record",
            "var/console/execution.json",
        ],
        cwd=instance.workspace,
        timeout=120,
    )
    return result.returncode, (result.stdout or result.stderr or "").strip()


def execution_stop(instance: Instance) -> tuple[int, str]:
    result = proc.run_as_user(
        instance.authorized_uid,
        _gid(instance.authorized_user),
        instance.authorized_user,
        [
            str(instance.workspace / ".venv" / "bin" / "python"),
            "-m",
            "aigate.execution",
            "stop",
            "--record",
            "var/console/execution.json",
        ],
        cwd=instance.workspace,
        timeout=120,
    )
    return result.returncode, (result.stdout or result.stderr or "").strip()


def _gid(user: str) -> int:
    import pwd

    try:
        return pwd.getpwnam(user).pw_gid
    except KeyError as error:
        raise AdminError(f"el usuario {user} no existe en el sistema") from error


# --- verificación funcional de los seis flujos ----------------------------------------------


def verify_flows(instance: Instance, evidence: Path, timeout: int = 300) -> tuple[int, str]:
    """Sondas reales de los seis flujos E7 contra el helper, sin aplicar ni tocar políticas.

    Reutiliza ``scripts/lab_demo.py verify``, que ejecuta la verificación independiente de la
    consola (agente, hijo y control externo en ambos puertos fijos) y guarda la evidencia.
    """
    result = proc.run_as_user(
        instance.authorized_uid,
        _gid(instance.authorized_user),
        instance.authorized_user,
        [
            str(instance.workspace / ".venv" / "bin" / "python"),
            str(instance.workspace / paths.LAB_DEMO),
            "verify",
            "--out",
            str(evidence),
        ],
        cwd=instance.workspace,
        timeout=timeout,
    )
    return result.returncode, ((result.stdout or "") + (result.stderr or "")).strip()
