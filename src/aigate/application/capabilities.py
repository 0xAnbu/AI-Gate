"""Capacidades de plataforma normalizadas para cualquier interfaz.

El frontend no decide qué se puede hacer: representa el estado que declara el
backend. Cada responsabilidad dependiente del sistema se publica con una de las
cinco situaciones del mandato, nunca con un booleano ambiguo:

``implemented``
    Hay implementación para esta plataforma, pero no se ha sondeado su
    disponibilidad en este proceso.
``available``
    Implementada y utilizable ahora mismo.
``unavailable``
    Implementada, pero no utilizable en esta máquina (falta una herramienta, un
    permiso o un recurso). El motivo es accionable.
``unsupported``
    No hay implementación para esta plataforma.
``unvalidated``
    Implementada y sondeada, pero no acreditada en esta plataforma: se ejecuta,
    todavía no se ha demostrado extremo a extremo.

Ninguna capacidad concede autorización. El backend vuelve a comprobar
precondiciones al ejecutar cada operación.
"""

from __future__ import annotations

import shutil
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from aigate import platform

CAPABILITY_STATES = (
    "implemented",
    "available",
    "unavailable",
    "unsupported",
    "unvalidated",
)


@dataclass(frozen=True)
class Capability:
    """Estado de una responsabilidad dependiente del sistema."""

    name: str
    implementation: str
    state: str
    reason: str = ""
    evidence: dict[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.state not in CAPABILITY_STATES:
            raise ValueError(f"estado de capacidad desconocido: {self.state}")


@dataclass(frozen=True)
class Probe:
    """Resultado de sondeo: estado propuesto, motivo y evidencias."""

    state: str
    reason: str = ""
    evidence: dict[str, str] = field(default_factory=dict)


def _tool(name: str) -> bool:
    return shutil.which(name) is not None


def _probe_execution() -> Probe:
    from aigate import execution

    support = execution.backend_support()
    evidence = {
        "capability": "execution",
        "platform": platform.name(),
    }
    if support.ok:
        return Probe("available", "", evidence)
    return Probe("unavailable", support.reason, evidence)


def _probe_scope() -> Probe:
    if platform.WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        return Probe(
            "unvalidated",
            "el ámbito por SID está implementado; no acreditado en Windows real",
            {"capability": "scope"},
        )
    if _tool("unshare"):
        return Probe("available", "", {"capability": "scope", "tool": "unshare"})
    return Probe(
        "unavailable",
        "unshare no está en PATH: no se puede acreditar un network namespace",
        {"capability": "scope"},
    )


def _probe_observation() -> Probe:
    if platform.WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        return Probe(
            "unvalidated",
            "tabla de conexiones + ETW implementadas; no acreditadas en Windows real",
            {"capability": "observation"},
        )
    proc = Path("/proc")
    if proc.is_dir():
        return Probe("available", "", {"capability": "observation", "path": str(proc)})
    return Probe(
        "unavailable",
        "/proc no está disponible en este sistema",
        {"capability": "observation"},
    )


def _probe_capture() -> Probe:
    if platform.WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        pktmon = Path("C:/Windows/System32/Pktmon.exe")
        present = pktmon.is_file()
        state = "unvalidated" if present else "unavailable"
        # Un estado `unvalidated` explica siempre qué falta por acreditar: la captura real con
        # Pktmon y su procesado con Zeek no están medidos en Windows (mandato: no declarar una
        # plataforma validada sin evidencia).
        reason = (
            "Pktmon disponible; la captura real y su procesado con Zeek no están acreditados "
            "en Windows"
            if present
            else "Pktmon.exe no encontrado"
        )
        return Probe(state, reason, {"capability": "capture", "pktmon": str(pktmon)})
    missing = [tool for tool in ("tcpdump", "zeek") if not _tool(tool)]
    evidence = {"capability": "capture"}
    if missing:
        return Probe(
            "unavailable",
            f"faltan herramientas de captura en PATH: {', '.join(missing)}",
            evidence,
        )
    return Probe("available", "", evidence)


def _probe_enforcement() -> Probe:
    if platform.WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        fwpuclnt = Path("C:/Windows/System32/Fwpuclnt.dll")
        present = fwpuclnt.is_file()
        state = "unvalidated" if present else "unavailable"
        # Igual que en la captura: `unvalidated` dice qué falta por acreditar (la aplicación
        # real de reglas por WFP no está medida en Windows), y sólo `unavailable` habla de la
        # pieza que no está.
        reason = (
            "WFP disponible; la aplicación real de reglas en Windows no está acreditada"
            if present
            else "Fwpuclnt.dll no encontrado"
        )
        return Probe(
            state,
            reason,
            {"capability": "enforcement", "wfp": str(fwpuclnt)},
        )
    if _tool("nft"):
        return Probe("available", "", {"capability": "enforcement", "tool": "nft"})
    return Probe(
        "unavailable",
        "nft no está en PATH: no hay motor de enforcement disponible",
        {"capability": "enforcement"},
    )


def _probe_helper() -> Probe:
    from aigate.enforcement.client import HELPER_PATH

    installed = Path(HELPER_PATH)
    evidence = {"capability": "helper", "path": str(installed)}
    if installed.is_file():
        return Probe("available", "", evidence)
    if platform.WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        return Probe(
            "unvalidated",
            "helper por Named Pipe implementado; servicio no instalado",
            evidence,
        )
    return Probe(
        "unavailable",
        f"helper privilegiado no instalado en {installed}",
        evidence,
    )


def _probe_install() -> Probe:
    tool = "pwsh" if platform.WINDOWS else "bash"
    evidence = {"capability": "install", "tool": tool}
    return Probe("available" if _tool(tool) else "implemented", "", evidence)


_PROBES: dict[str, Callable[[], Probe]] = {
    "execution": _probe_execution,
    "scope": _probe_scope,
    "observation": _probe_observation,
    "capture": _probe_capture,
    "enforcement": _probe_enforcement,
    "helper": _probe_helper,
    "install": _probe_install,
}


def capability_report(
    probes: dict[str, Callable[[], Probe]] | None = None,
) -> list[Capability]:
    """Estado normalizado de cada responsabilidad, en orden estable."""
    implementations = platform.capabilities()
    selected = dict(_PROBES if probes is None else probes)
    report: list[Capability] = []
    for name, implementation in implementations.items():
        probe = selected.get(name)
        if probe is None:
            report.append(
                Capability(
                    name=name,
                    implementation=implementation,
                    state="implemented",
                    reason="sin sondeo de disponibilidad para esta responsabilidad",
                )
            )
            continue
        result = probe()
        report.append(
            Capability(
                name=name,
                implementation=implementation,
                state=result.state,
                reason=result.reason,
                evidence=dict(result.evidence),
            )
        )
    return report
