"""Rutas, constantes e identificadores del producto: una sola fuente de verdad.

Ninguna de estas rutas se puede redefinir por variable de entorno. El orquestador ejecuta código
privilegiado y una ruta configurable desde fuera sería una vía para hacer que root ejecute o
instale algo escribible por el operador o por el agente. Toda función que necesite una ruta
distinta (las pruebas, por ejemplo) la recibe como argumento.
"""

from __future__ import annotations

import os
import re
import stat
from dataclasses import dataclass
from pathlib import Path

#: Nombre del producto en la salida del operador.
PRODUCT = "AI-Gate"

#: Raíz administrativa: código protegido, revisiones, estado y registros.
ADMIN_ROOT = Path("/opt/aigate")

#: Origen aprobado. Frontera de confianza (D-047): las actualizaciones solo pueden venir de aquí.
ORIGIN = "https://github.com/0xAnbu/AI-Gate.git"

#: Refs que identifican la revisión publicada.
MAIN_REF = "refs/heads/main"

#: Intérprete del sistema para el orquestador y para el helper (biblioteca estándar, aislado).
#: El orquestador necesita la misma versión que el producto (``requires-python`` de
#: ``pyproject.toml``); ``linux-aigate.sh`` lo comprueba antes de ejecutar nada. El helper instalado
#: admite 3.12 o superior, así que su contrato no cambia.
SYSTEM_PYTHON = Path("/usr/bin/python3")

#: Salud del servidor único: la identidad y la versión viajan en el cuerpo.
HEALTH_PATH = "/api/v1/system/health"
CONSOLE_PORT = 8501

#: Laboratorio E7 (P-31/D-051): namespace, par veth, IP del fixture y puertos fijos.
NETNS = "aigate-e7"
VETH_HOST = "veth-h-e7"
VETH_NS = "veth-n-e7"
LAB_HOST_IP = "10.203.7.1"
LAB_ALLOWED_PORT = 18080
LAB_BLOCKED_PORT = 18443
LAB_SUBNET = "10.203.7.0/30"
AGENT = "lab-agent"
#: Tabla propia del egreso en el host (D-085) y su comentario de propiedad, que `lab_setup.sh`
#: escribe en el namespace de red del laboratorio. El test de consistencia impide que se separen.
EGRESS_TABLE = "aigate_e7"
EGRESS_MARK = "tabla de egreso del laboratorio: AI-Gate no debe tocarla"
EGRESS_STATE = Path("/run/aigate-e7")
NETNS_CONF = Path("/etc/netns")
DNS_FALLBACK = ("1.1.1.1", "9.9.9.9")

#: Helper privilegiado instalado por ``scripts/enforcer_install.sh`` (D-047).
HELPER_WRAPPER = Path("/usr/local/libexec/aigate-enforcer")
HELPER_LIB = Path("/usr/local/lib/aigate-enforcer")
ENFORCER_CONF = Path("/etc/aigate/enforcer.json")
ENFORCER_SUMS = Path("/etc/aigate/enforcer.sha256")
ENFORCER_VERSION = Path("/etc/aigate/enforcer.version")
SUDOERS = Path("/etc/sudoers.d/aigate-enforcer")
HELPER_STATE = Path("/var/lib/aigate-enforcer")
ENFORCER_MODULES = (
    "__init__",
    "nft",
    "scope",
    "engine",
    "engine_nft",
    "helper",
)
ENFORCER_PLATFORM_MODULES = ("__init__", "locks", "winjob", "winproc")

#: Scripts reutilizados (relativos a la raíz de la revisión). En la raíz del repositorio solo vive
#: lo que el operador lanza directamente (`linux-aigate.sh`); el resto es mecanismo interno.
LAUNCHER = "scripts/linux-launcher.sh"
ENFORCER_INSTALL = "scripts/enforcer_install.sh"
LAB_SETUP = "scripts/lab_setup.sh"
LAB_DEMO = "scripts/lab_demo.py"

#: Áreas cuya huella decide qué componentes hay que refrescar en una actualización.
DEPENDENCY_FILES = ("requirements.txt", "requirements-dev.txt", "pyproject.toml")
FRONTEND_FILES = ("frontend/package.json", "frontend/package-lock.json", "frontend/index.html")
FRONTEND_TREES = ("frontend/src", "frontend/public")
ENFORCER_FILES = tuple(f"src/aigate/enforcement/{name}.py" for name in ENFORCER_MODULES) + tuple(
    f"src/aigate/platform/{name}.py" for name in ENFORCER_PLATFORM_MODULES
)
ADMIN_TREES = ("src/aigate/admin",)
SCRIPT_TREES = ("scripts",)

#: Estados operativos del producto (``docs/OPERATIONS.md``).
STATES = (
    "STOPPED",
    "STARTING",
    "RUNNING",
    "STOPPING",
    "UPDATING",
    "DEGRADED",
    "FAILED",
)
#: Estados en los que el producto no está en reposo y una interrupción deja trabajo a medias.
TRANSIENT_STATES = ("STARTING", "STOPPING", "UPDATING")

_REVISION = re.compile(r"^[0-9a-f]{40}$")
_USERNAME = re.compile(r"^[a-z_][a-z0-9_-]{0,31}$")


@dataclass(frozen=True)
class Layout:
    """Disposición en disco de una instalación administrativa.

    ``root`` es inyectable para las pruebas; en producción es siempre :data:`ADMIN_ROOT`, no una
    variable de entorno.
    """

    root: Path = ADMIN_ROOT

    @property
    def releases(self) -> Path:
        return self.root / "releases"

    @property
    def state(self) -> Path:
        return self.root / "state"

    @property
    def logs(self) -> Path:
        return self.root / "logs"

    @property
    def active_pointer(self) -> Path:
        return self.state / "active"

    @property
    def instance_file(self) -> Path:
        return self.state / "instance.json"

    @property
    def state_file(self) -> Path:
        return self.state / "state.json"

    @property
    def runtime_file(self) -> Path:
        return self.state / "runtime.json"

    @property
    def lock_file(self) -> Path:
        return self.state / "admin.lock"

    @property
    def operations_log(self) -> Path:
        return self.logs / "operations.jsonl"

    def release(self, revision: str) -> Path:
        """Directorio de una revisión instalada (validado: nunca acepta rutas arbitrarias)."""
        if not _REVISION.match(revision):
            raise ValueError(f"revisión no válida: {revision!r}")
        return self.releases / revision

    def run_log(self, command: str, stamp: str) -> Path:
        return self.logs / f"{command}-{stamp}.log"


def is_revision(value: str) -> bool:
    return bool(_REVISION.match(value))


def is_username(value: str) -> bool:
    return bool(_USERNAME.match(value))


def normalize_origin(url: str) -> str:
    """``host/owner/repo`` en minúsculas: compara HTTPS y SSH del mismo repositorio.

    ``https://github.com/0xAnbu/AI-Gate.git``, ``git@github.com:0xAnbu/AI-Gate.git`` y
    ``ssh://git@github.com/0xAnbu/AI-Gate`` producen el mismo valor. No se compara la URL literal
    porque el mismo repositorio se clona por HTTPS y por SSH según la máquina.
    """
    text = url.strip()
    if not text:
        return ""
    if "@" in text.split("://", 1)[0] and "://" not in text:
        text = text.replace(":", "/", 1)  # forma scp: git@host:owner/repo
    for prefix in ("https://", "http://", "ssh://", "git://", "file://"):
        if text.startswith(prefix):
            text = text[len(prefix) :]
            break
    if "@" in text:
        text = text.split("@", 1)[1]
    text = text.rstrip("/")
    if text.endswith(".git"):
        text = text[: -len(".git")]
    return text.lower()


def real_root() -> bool:
    """¿Root del sistema? Un user namespace mapea uid 0 sin ser root del host."""
    if os.geteuid() != 0:
        return False
    try:
        with open("/proc/self/uid_map", encoding="utf-8") as handle:
            fields = handle.read().split()
    except OSError:
        return True
    return len(fields) >= 3 and fields[0] == "0" and fields[1] == "0" and fields[2] == "4294967295"


def protected(path: Path, owner: int = 0, *, check_parents: bool = True) -> bool:
    """¿La ruta —y, salvo que se pida lo contrario, sus ancestros— es de ``owner`` y no escribible
    por grupo u otros? Un ancestro escribible por terceros permitiría sustituir la ruta entera."""
    current = Path(path)
    while True:
        try:
            info = current.stat()
        except OSError:
            return False
        if info.st_uid != owner or info.st_mode & (stat.S_IWGRP | stat.S_IWOTH):
            return False
        if not check_parents or current == current.parent:
            return True
        current = current.parent


def symlinks_or_foreign_ownership(root: Path, owner: int = 0) -> list[Path]:
    """Ficheros de un árbol que no son de ``owner``, son escribibles por terceros o son enlaces."""
    problems: list[Path] = []
    for base, directories, files in os.walk(root, followlinks=False):
        for name in [*directories, *files]:
            candidate = Path(base) / name
            try:
                info = candidate.lstat()
            except OSError:
                problems.append(candidate)
                continue
            if stat.S_ISLNK(info.st_mode):
                problems.append(candidate)
            elif info.st_uid != owner or info.st_mode & (stat.S_IWGRP | stat.S_IWOTH):
                problems.append(candidate)
    return problems
