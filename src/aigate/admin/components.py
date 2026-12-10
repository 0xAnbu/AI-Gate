"""Sondas de solo lectura de los componentes que la tabla de estado resume.

Cada sonda devuelve un dato observado (no una suposición) y el estado que le corresponde con el
vocabulario cerrado de :mod:`report`. Se usan desde ``up`` (para comprobar el resultado antes de
darlo por bueno) y desde ``status``/``verify`` (para informar sin modificar nada).
"""

from __future__ import annotations

import os
import shutil
import subprocess
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from typing import Any

from . import paths, proc
from .runtime import Instance

#: Códigos de `python -m aigate.api --check-bundle` (contrato del producto).
BUNDLE_STATES = {
    0: ("OK", "ok"),
    3: ("ERROR", "missing"),
    4: ("ERROR", "incompatible"),
    5: ("WARNING", "stale"),
}

MIN_PYTHON = (3, 14)


@dataclass(frozen=True)
class Probe:
    state: str
    detail: str


def dependencies_hash(workspace: Path) -> str:
    """Misma huella que usa ``linux-launcher.sh``: una sola idea de «dependencias sin cambios»."""
    hasher = sha256()
    for relative in ("requirements.txt", "requirements-dev.txt", "pyproject.toml"):
        try:
            hasher.update((workspace / relative).read_bytes())
        except OSError:
            hasher.update(b"absent")
    return hasher.hexdigest()


def python_environment(instance: Instance) -> Probe:
    """¿Existe el entorno virtual del checkout y es de la versión que exige el proyecto?"""
    python = instance.workspace / ".venv" / "bin" / "python"
    if not os.access(python, os.X_OK):
        return Probe("ERROR", "no existe .venv (lo crea 'up')")
    result = subprocess.run(
        [str(python), "-c", "import sys; print('.'.join(map(str, sys.version_info[:3])))"],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
        stdin=subprocess.DEVNULL,
    )
    version = (result.stdout or "").strip()
    if result.returncode != 0 or not version:
        return Probe("ERROR", "el intérprete de .venv no responde")
    parts = tuple(int(item) for item in version.split(".")[:2] if item.isdigit())
    if parts < MIN_PYTHON:
        return Probe("ERROR", f"Python {version} < {' '.join(map(str, MIN_PYTHON))}")
    return Probe("OK", f"Python {version}")


def dependencies(instance: Instance) -> Probe:
    """Dependencias instaladas y vigentes: la huella del entorno coincide con la del proyecto."""
    stamp = instance.workspace / ".venv" / ".aigate-requirements.sha256"
    current = dependencies_hash(instance.workspace)
    try:
        recorded = stamp.read_text(encoding="utf-8").strip()
    except OSError:
        return Probe("WARNING", "entorno sin huella de dependencias ('up' la escribe)")
    if recorded != current:
        return Probe("WARNING", "cambiaron requirements/pyproject desde la última instalación")
    python = instance.workspace / ".venv" / "bin" / "python"
    result = subprocess.run(
        [
            str(python),
            "-c",
            "import joblib, numpy, pandas, sklearn, yaml, aigate",
        ],
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
        stdin=subprocess.DEVNULL,
    )
    if result.returncode != 0:
        return Probe("ERROR", "el entorno no importa las dependencias del producto")
    return Probe("OK", "huella y módulos conformes")


def frontend(instance: Instance) -> Probe:
    """Integridad y vigencia del artefacto compilado, sin Node (códigos 0/3/4/5 del producto)."""
    python = instance.workspace / ".venv" / "bin" / "python"
    if not os.access(python, os.X_OK):
        return Probe("ERROR", "sin .venv no se puede comprobar el artefacto")
    result = subprocess.run(
        [str(python), "-m", "aigate.api", "--check-bundle"],
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
        stdin=subprocess.DEVNULL,
        cwd=str(instance.workspace),
    )
    state, name = BUNDLE_STATES.get(result.returncode, ("ERROR", f"código {result.returncode}"))
    files = ""
    for line in (result.stdout or "").splitlines():
        if line.startswith("files:"):
            files = f"{line.split(':', 1)[1].strip()} ficheros"
    if state == "OK":
        return Probe(state, f"artefacto íntegro y vigente ({files})")
    return Probe(state, f"artefacto {name}")


def sudoers_integrity() -> Probe:
    """La regla de sudoers del helper: existe, es de root y no autoriza argumentos."""
    path = paths.SUDOERS
    try:
        info = path.stat()
        content = path.read_text(encoding="utf-8").strip().splitlines()
    except OSError:
        return Probe("NOT_APPLICABLE", "sin regla de sudoers (helper no instalado)")
    if info.st_uid != 0 or info.st_mode & 0o022:
        return Probe("ERROR", f"propiedad o permisos cambiados ({oct(info.st_mode & 0o777)})")
    line = content[0] if content else ""
    if str(paths.HELPER_WRAPPER) not in line or '""' not in line:
        return Probe("ERROR", "la regla no apunta al helper sin argumentos")
    return Probe("OK", f"una regla para {paths.HELPER_WRAPPER} sin argumentos")


def cgroups(instance: Instance) -> Probe:
    """Identidad de ejecución (cgroups v2): 0 acreditada, 1 no, 2 sin registro, 3 sin soporte."""
    if not os.access(instance.workspace / ".venv" / "bin" / "python", os.X_OK):
        return Probe("ERROR", "sin .venv no se puede consultar la identidad de ejecución")
    code, output = _execution(instance, "verify")
    mapping = {
        0: ("OK", "contexto de ejecución acreditado"),
        1: ("WARNING", "contexto de ejecución no acreditado"),
        2: ("NOT_APPLICABLE", "sin registro de ejecución todavía"),
        3: ("UNSUPPORTED", "entorno sin soporte de unidades de usuario"),
    }
    state, detail = mapping.get(code, ("WARNING", f"código {code}"))
    if code not in mapping and output:
        detail = output.splitlines()[-1]
    return Probe(state, detail)


def _execution(instance: Instance, action: str) -> tuple[int, str]:
    from . import lab

    if action == "verify":
        return lab.execution_verify(instance)
    return lab.execution_stop(instance)


def connectivity() -> Probe:
    """Alcance real del perímetro: el laboratorio E7 no tiene NAT ni forwarding (D-051)."""
    from . import lab

    current = lab.namespace()
    if not current.present:
        return Probe("NONE", "sin laboratorio: no hay perímetro")
    route = subprocess.run(
        ["ip", "netns", "exec", paths.NETNS, "ip", "route"],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
        stdin=subprocess.DEVNULL,
    )
    has_default = any(line.startswith("default") for line in route.stdout.splitlines())
    if has_default:
        return Probe("WARNING", "el laboratorio tiene ruta por defecto (egreso no previsto)")
    return Probe("LAB_ONLY", f"solo {paths.LAB_SUBNET} y loopback")


def kernel_consistency() -> Probe:
    """Coherencia entre lo que el producto necesita del kernel y lo que hay."""
    problems: list[str] = []
    if not os.access("/usr/bin/nft", os.X_OK) and shutil.which("nft") is None:
        problems.append("nft ausente")
    if not Path("/proc/self/ns/net").exists():
        problems.append("sin network namespaces")
    if not Path("/sys/fs/cgroup/cgroup.controllers").exists():
        problems.append("cgroups v2 no disponible (identidad de ejecución)")
    if problems:
        return Probe("UNSUPPORTED", ", ".join(problems))
    return Probe("CONSISTENT", f"nft y namespaces disponibles; kernel {os.uname().release}")


def process_identity(pid: int, expected_starttime: int | None = None) -> dict[str, Any]:
    """Identidad comprobable de un proceso (PID + starttime + línea de órdenes)."""
    current = proc.starttime(pid)
    return {
        "pid": pid,
        "starttime": current,
        "alive": current is not None
        and (expected_starttime is None or current == expected_starttime),
        "cmdline": proc.cmdline(pid),
    }


# --- construcción del artefacto del frontend (solo cuando hace falta) ------------------------


def node_tools() -> tuple[bool, str]:
    node = shutil.which("node")
    npm = shutil.which("npm")
    if node is None or npm is None:
        return False, "Node/npm no están instalados (solo hacen falta para construir el artefacto)"
    version = subprocess.run(
        [node, "--version"], capture_output=True, text=True, timeout=60, check=False
    ).stdout.strip()
    return True, f"node {version}"


def build_bundle(instance: Instance) -> None:
    """Compila el artefacto del frontend **como el usuario autorizado**, nunca como root.

    Es la única parte del arranque que necesita Node, y solo se ejecuta cuando el artefacto es
    ausente, incoherente o no vigente: un bundle correcto no se reconstruye.
    """
    from .runtime import AdminError

    available, detail = node_tools()
    frontend = instance.workspace / "frontend"
    if not frontend.is_dir():
        raise AdminError(f"no existe {frontend} en el checkout ordinario")
    if not available:
        raise AdminError(
            detail,
            action="instala Node >= 22 (solo para construir) o usa una versión empaquetada con "
            "frontend/dist incluido",
        )
    gid = _gid(instance.authorized_user)
    if _needs_npm_install(frontend):
        installed = proc.run_as_user(
            instance.authorized_uid,
            gid,
            instance.authorized_user,
            ["npm", "ci", "--no-audit", "--no-fund"],
            cwd=frontend,
            timeout=1800,
        )
        proc.must_succeed(
            installed,
            "npm ci en el frontend",
            action="comprueba la red hacia el registro npm y el registro de esta operación",
        )
    built = proc.run_as_user(
        instance.authorized_uid,
        gid,
        instance.authorized_user,
        ["npm", "run", "build"],
        cwd=frontend,
        timeout=1800,
    )
    proc.must_succeed(built, "npm run build", action="revisa la salida de Vite en el registro")


def _needs_npm_install(frontend: Path) -> bool:
    """¿Hay que instalar dependencias del frontend? Solo si faltan o si el lockfile es más nuevo."""
    modules = frontend / "node_modules"
    if not modules.is_dir():
        return True
    lock = frontend / "package-lock.json"
    marker = modules / ".package-lock.json"
    if not lock.is_file() or not marker.is_file():
        return False
    return lock.stat().st_mtime > marker.stat().st_mtime


def _gid(user: str) -> int:
    import pwd

    return pwd.getpwnam(user).pw_gid
