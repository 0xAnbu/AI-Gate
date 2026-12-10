"""Configuración del servidor de la consola: rutas, transporte y capacidades.

Todo lo que decide qué fichero, transporte, agente o destino se usa sale de aquí
(variables de entorno del servidor), nunca del navegador. La presentación solo representa
lo que esta configuración declara; ninguna capacidad aquí concedida autoriza una operación.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

from aigate import platform
from aigate.enforcement import demo
from aigate.enforcement.client import (
    LocalTransport,
    SudoTransport,
    Transport,
    build_default_transport,
)
from aigate.enforcement.engine import select as select_engine
from aigate.enforcement.helper import CONFIG_PATH, Enforcer, Rejected, load_config

ROOT: Final = Path(__file__).resolve().parents[3]
AGENT: Final = demo.AGENT
CONSOLE_ENV: Final = "AIGATE_CONSOLE_DIR"
TRANSPORT_ENV: Final = "AIGATE_ENFORCER_TRANSPORT"
#: Alias corto del transporte: lo usan los scripts de Windows (``run.ps1``).
TRANSPORT_ENV_SHORT: Final = "AIGATE_TRANSPORT"
LAB_CONFIG_ENV: Final = "AIGATE_ENFORCER_LAB_CONFIG"
RUN_DIR_ENV: Final = "AIGATE_LAB_RUN_DIR"
EXECUTION_RECORD_ENV: Final = "AIGATE_EXECUTION_RECORD"
TRANSPORTS: Final = ("sudo", "userns-lab", "pipe")
#: Nombre del named pipe del helper en Windows si su configuración no lo indica.
PIPE_NAME: Final = "aigate-enforcer"
#: Configuración del helper en Windows: la misma ruta que deja ``install-helper.ps1``.
PIPE_CONFIG: Final = Path("C:/ProgramData/AIGate/enforcer.json")
#: Nombre del ámbito acreditado según el tipo de identidad del backend.
SCOPE_LABELS: Final[dict[str, str]] = {"netns": "Namespace", "sid": "Identidad (SID)"}


class ConsoleError(RuntimeError):
    """Error accionable para el operador (configuración, entrada o precondición).

    ``code`` es opcional y estable: cuando el caso de uso sabe distinguir la causa
    (una confirmación invalidada, un reconocimiento pendiente) la declara aquí, y el
    contrato HTTP la publica sin tener que interpretar el mensaje.
    """

    def __init__(self, message: str, code: str = "") -> None:
        self.code = code
        super().__init__(message)


# --- configuración del servidor ---------------------------------------------------------------


def _absolute(env: dict[str, str], name: str) -> Path | None:
    value = env.get(name)
    if not value:
        return None
    path = Path(value).expanduser()
    if not path.is_absolute():
        raise ConsoleError(f"{name} debe ser una ruta absoluta, no {value!r}")
    return path


@dataclass(frozen=True)
class ConsoleConfig:
    root: Path
    store_dir: Path | None
    console_dir: Path
    run_dir: Path
    transport: str = "sudo"
    lab_config: Path | None = None
    agent: str = AGENT
    execution_record: Path | None = None

    @property
    def processed_root(self) -> Path:
        return self.root / "data" / "processed"

    @property
    def inventory(self) -> Path:
        return self.processed_root / "dataset_sessions.tsv"

    @property
    def manifests_dir(self) -> Path:
        return self.root / "data" / "manifests" / "v2"

    @property
    def model_dir(self) -> Path:
        return self.root / "models" / "flow-classifier"

    @property
    def fixtures_dir(self) -> Path:
        return self.root / "fixtures" / "policy"

    @property
    def uploads_dir(self) -> Path:
        return self.console_dir / "uploads"

    @property
    def execution(self) -> Path:
        """Registro de identidad de la ejecución del agente (solo lectura desde la consola)."""
        return self.execution_record or self.console_dir / "execution.json"

    def lab(self) -> demo.LabConfig:
        """Destino y sondas del laboratorio de red: fijos en el servidor (no los elige la web)."""
        return demo.LabConfig(
            agent_socket=self.run_dir / "agent.sock",
            agent_info=self.run_dir / "agent.json",
            fixture_server=self.root / "fixtures" / "fixture_server.py",
        )

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> ConsoleConfig:
        env = dict(os.environ if env is None else env)
        transport = env.get(TRANSPORT_ENV) or env.get(TRANSPORT_ENV_SHORT) or default_transport()
        if transport not in TRANSPORTS:
            raise ConsoleError(f"{TRANSPORT_ENV} debe ser uno de {TRANSPORTS}")
        lab_config = _absolute(env, LAB_CONFIG_ENV)
        if transport == "userns-lab" and lab_config is None:
            raise ConsoleError(f"{TRANSPORT_ENV}=userns-lab exige {LAB_CONFIG_ENV}")
        console_dir = _absolute(env, CONSOLE_ENV) or ROOT / "var" / "console"
        return cls(
            root=ROOT,
            store_dir=None,  # PolicyStore: $AIGATE_POLICY_STORE o var/policy del checkout
            console_dir=console_dir,
            run_dir=_absolute(env, RUN_DIR_ENV) or platform.run_dir(console_dir),
            transport=transport,
            lab_config=lab_config,
            execution_record=_absolute(env, EXECUTION_RECORD_ENV),
        )


def default_transport() -> str:
    """Transporte por defecto: named pipe del helper en Windows, ``sudo`` en Linux."""
    return "pipe" if platform.WINDOWS else "sudo"


def capabilities(cfg: ConsoleConfig) -> dict[str, str]:
    """Backend activo por responsabilidad del sistema, con plataforma y transporte elegido."""
    return platform.capabilities() | {"platform": platform.name(), "transport": cfg.transport}


def scope_label(evidence: dict[str, Any] | None) -> str:
    """Nombre del ámbito acreditado: namespace de red en Linux, SID en Windows."""
    return SCOPE_LABELS.get(str((evidence or {}).get("scope_kind")), "Ámbito")


def build_transport(cfg: ConsoleConfig) -> Transport:
    """Transporte del helper que fija la configuración del servidor.

    * ``pipe`` (Windows): helper privilegiado por named pipe local;
    * ``sudo`` (Linux): la regla fija ``sudo -n /usr/local/libexec/aigate-enforcer``;
    * ``userns-lab`` (Linux): núcleo en proceso, solo dentro de un namespace de usuario.

    ``pipe`` lo resuelve ``build_default_transport`` con el nombre que declara la
    configuración del helper; ``sudo`` es la regla fija de Linux.
    """
    if cfg.transport == "pipe":
        return build_default_transport(pipe_name=helper_pipe_name(cfg))
    if cfg.transport == "sudo":
        return SudoTransport()
    if not platform.sandboxed():
        raise ConsoleError("userns-lab solo se admite dentro de un namespace de usuario (unshare)")
    config = load_config(cfg.lab_config, require_root=False)
    return LocalTransport(Enforcer(config, select_engine(config)), platform.current_uid())


def helper_config(cfg: ConsoleConfig) -> Path:
    """Configuración del helper que puede leer la consola: la del laboratorio o la instalada."""
    if cfg.lab_config is not None:
        return cfg.lab_config
    return PIPE_CONFIG if platform.WINDOWS else Path(CONFIG_PATH)


def helper_pipe_name(cfg: ConsoleConfig) -> str:
    """Nombre del named pipe declarado por el helper; el valor por defecto fuera de Windows."""
    if not platform.WINDOWS:  # pragma: no cover - el pipe solo existe en Windows
        return PIPE_NAME
    source = helper_config(cfg)
    if not source.is_file():
        return PIPE_NAME
    try:
        return load_config(source, require_root=False).get("pipe_name") or PIPE_NAME
    except (OSError, ValueError, Rejected) as error:
        raise ConsoleError(f"configuración del helper ilegible ({source}): {error}") from error
