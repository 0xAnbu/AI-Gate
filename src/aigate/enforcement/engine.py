"""Contrato del motor de enforcement: lo único que cambia entre nftables y WFP.

El estado (epoch/generación/token), la idempotencia por ``request_id``, la reconciliación y
la verificación comparan *formas* de datos, no tecnologías. Este módulo fija esas formas y
selecciona el motor de la plataforma:

* :class:`TableState`/``Header``/``Entry`` — plan y estado del kernel, definidos en
  :mod:`aigate.enforcement.nft`, que es el planificador **compartido** (selectores, huellas,
  orden de instalación);
* :class:`Pin` — ámbito fijado durante una petición (namespace de red o identidad de
  seguridad) con su evidencia para la consola;
* :class:`Engine` — las siete operaciones que un backend debe implementar;
* :func:`select` — motor de la plataforma actual (``NftEngine`` o ``WfpEngine``).

Un motor nunca recibe texto libre del cliente: recibe entradas tipadas ya validadas y la
configuración privilegiada del servidor.
"""

from __future__ import annotations

import os
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final, Protocol

from aigate import platform

from .nft import (
    ABSENT,
    MAX_ENTRIES,
    Entry,
    Header,
    PlanError,
    TableState,
    canonical,
    parse_entries,
    plan_digest,
)

__all__ = [
    "ABSENT",
    "MAX_ENTRIES",
    "BackendError",
    "Engine",
    "Entry",
    "Header",
    "Pin",
    "PlanError",
    "Scope",
    "TableState",
    "canonical",
    "parse_entries",
    "plan_digest",
    "select",
]


class BackendError(RuntimeError):
    """El backend no pudo compilar o aplicar el plan; el estado anterior se conserva."""


@dataclass
class Pin:
    """Ámbito fijado durante una petición; ``close`` libera lo que haya que liberar.

    ``id`` es la identidad comparada con el vínculo persistido (``binding.netns_id`` en el
    estado): inodo del namespace de red en Linux, SID del ámbito en Windows.
    """

    id: str
    evidence: dict[str, Any] = field(default_factory=dict)
    fd: int | None = None

    def close(self) -> None:
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None


class Scope(Protocol):
    """Ejecución del agente acreditada contra el kernel (proceso y ámbito juntos)."""

    id: str

    def evidence(self) -> dict[str, Any]: ...

    def close(self) -> None: ...


class Engine(Protocol):
    """Backend de enforcement. Todas las operaciones son de ámbito cerrado y sin texto libre."""

    backend: str

    def describe(self) -> dict[str, str]:
        """Identificación del backend para ``status`` y la consola."""

    def authorized_caller(self, config: dict[str, Any], caller: Any) -> bool:
        """¿La identidad del llamante (uid o SID) es la autorizada por la configuración?"""

    def pin(self, agent_cfg: dict[str, Any], config: dict[str, Any]) -> Pin:
        """Fija el ámbito del agente; rechaza el del host."""

    def accredit(
        self, agent: str, process: dict[str, Any], agent_cfg: dict[str, Any], config: dict[str, Any]
    ) -> Scope:
        """Comprueba que ``{pid, starttime}`` sigue vivo y pertenece al ámbito."""

    def recheck(self, scope: Scope) -> list[str]:
        """Problemas si proceso o ámbito cambiaron desde :meth:`accredit`; vacío = igual."""

    def table(self, pin: Pin) -> TableState:
        """Estado propio observado en el kernel (existe, cabecera, contadores)."""

    def verify(
        self,
        table: TableState,
        entries: Sequence[Entry],
        agent_cfg: dict[str, Any],
        header: Header | None,
    ) -> list[str]:
        """Diferencias entre el kernel y el plan pretendido; vacío = verificado."""

    def check(
        self, pin: Pin, entries: Sequence[Entry], agent_cfg: dict[str, Any], header: Header
    ) -> None:
        """Valida el plan sin dejar rastro (compilación/transacción abortada)."""

    def install(
        self,
        pin: Pin,
        entries: Sequence[Entry] | None,
        agent_cfg: dict[str, Any],
        header: Header | None,
    ) -> None:
        """Sustituye el estado propio por ``entries`` (``None`` = retirarlo) de forma atómica."""

    def ruleset_digest(self, pin: Pin | None, exclude_own: bool) -> str:
        """Huella del estado ajeno, para comprobar que no se toca (``pin=None`` = host)."""


def select(config: dict[str, Any], proc: Path = Path("/proc")) -> Engine:
    """Motor de la plataforma actual. La configuración es la del lado privilegiado."""
    if platform.WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        from .wfp import WfpEngine

        return WfpEngine(config)
    from .engine_nft import NftEngine

    return NftEngine(config["nft_path"], proc=proc)


#: Nombre de la plataforma en los registros de ejecución del helper.
PLATFORM: Final = platform.name()
