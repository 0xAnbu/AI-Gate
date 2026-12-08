"""La capa de aplicación se sostiene sola: sin interfaz, sin singletons y con los mismos objetos.

Tres contratos que el desacoplamiento de #11 no puede perder:

* los casos de uso importan sin Streamlit ni FastAPI instalados (y sin importarlos de rebote);
* ``aigate.dashboard.*`` re-exporta **exactamente** esos objetos, no copias;
* ``ConsoleConfig.from_env`` conserva los contratos de entorno documentados.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

from aigate.application import config, facade, ports
from aigate.application.services import (
    execution,
    operations,
    revisions,
    simulation,
    sources,
    traffic,
    verification,
)
from aigate.dashboard import operations as compat_operations
from aigate.dashboard import services as compat_services
from aigate.dashboard import verification as compat_verification

ROOT = Path(__file__).resolve().parents[2]

#: Símbolos que cada módulo debe ofrecer a quien lo consume.
EXPECTED = {
    config: (
        "AGENT",
        "CONSOLE_ENV",
        "LAB_CONFIG_ENV",
        "ROOT",
        "TRANSPORTS",
        "TRANSPORT_ENV",
        "TRANSPORT_ENV_SHORT",
        "ConsoleConfig",
        "ConsoleError",
        "build_transport",
        "capabilities",
        "default_transport",
        "helper_config",
        "helper_pipe_name",
        "scope_label",
    ),
    sources: (
        "UPLOAD_MAX_BYTES",
        "UPLOAD_SUFFIXES",
        "LoadedSource",
        "Source",
        "available_sources",
        "inventory_rows",
        "store_upload",
    ),
    traffic: (
        "FILTER_KEYS",
        "category_counts",
        "evidence_classes",
        "facet_options",
        "facets",
        "filter_decisions",
        "load_traffic",
        "model_path",
        "monitor",
        "replay_frame",
        "replay_position",
    ),
    simulation: ("simulate", "simulation_key", "stale_reasons"),
    revisions: ("CORRELATION_LABELS", "correlate", "ref_identity"),
    operations: (
        "CONFIRMATION_TTL",
        "Journal",
        "KIND_LABELS",
        "OUTCOME_LABELS",
        "RESOLVED",
        "UNRESOLVED",
        "describe_operation",
        "now_iso",
        "outcome_of",
    ),
    execution: (
        "BLOCKING_RECOVERY",
        "REQUIRED",
        "agent_identity",
        "blocking",
        "execution_support",
        "execution_view",
        "readiness",
    ),
    verification: (
        "FIXTURE_NOTE",
        "PORTS",
        "baseline_for",
        "ensure_servers",
        "expectations",
        "is_current",
        "probe_round",
        "run",
        "servers_ready",
        "stop_servers",
        "verdicts",
    ),
    facade: ("Console",),
}

#: Lo que el adaptador de compatibilidad re-exporta del módulo que lo posee.
COMPAT = {
    compat_services: (
        (config, "ConsoleConfig"),
        (config, "ConsoleError"),
        (config, "TRANSPORT_ENV"),
        (config, "capabilities"),
        (config, "default_transport"),
        (sources, "Source"),
        (sources, "LoadedSource"),
        (sources, "available_sources"),
        (sources, "store_upload"),
        (traffic, "load_traffic"),
        (traffic, "filter_decisions"),
        (traffic, "replay_frame"),
        (simulation, "simulate"),
        (simulation, "stale_reasons"),
        (revisions, "correlate"),
        (operations, "Journal"),
        (execution, "execution_support"),
        (execution, "agent_identity"),
        (execution, "readiness"),
        (execution, "blocking"),
        (facade, "Console"),
    ),
    compat_operations: (
        (operations, "Journal"),
        (operations, "ConfirmationError"),
        (operations, "OperationInFlight"),
        (operations, "describe_operation"),
        (operations, "now_iso"),
    ),
    compat_verification: (
        (verification, "run"),
        (verification, "is_current"),
        (verification, "verdicts"),
        (verification, "PORTS"),
    ),
}

_PROBE = """
import sys

import aigate.application.config
import aigate.application.facade
import aigate.application.ports
import aigate.application.services.execution
import aigate.application.services.operations
import aigate.application.services.revisions
import aigate.application.services.simulation
import aigate.application.services.sources
import aigate.application.services.traffic
import aigate.application.services.verification

leaked = sorted(
    name for name in ("streamlit", "fastapi", "starlette", "uvicorn") if name in sys.modules
)
assert not leaked, leaked
"""


def test_every_service_module_exposes_its_contract() -> None:
    missing = {
        module.__name__: [name for name in names if not hasattr(module, name)]
        for module, names in EXPECTED.items()
    }
    assert not {module: names for module, names in missing.items() if names}


def test_application_layer_imports_without_the_interfaces() -> None:
    """En un proceso limpio no aparece ningún framework web al importar la aplicación."""
    result = subprocess.run(
        [sys.executable, "-c", _PROBE],
        capture_output=True,
        text=True,
        env={"PYTHONPATH": str(ROOT / "src"), "PYTHONHASHSEED": "0"},
        check=False,
    )
    assert result.returncode == 0, result.stderr[-2000:]


def test_compatibility_modules_reexport_the_same_objects() -> None:
    copied = {
        f"{module.__name__}.{name}": name
        for module, pairs in COMPAT.items()
        for owner, name in pairs
        if getattr(module, name) is not getattr(owner, name)
    }
    assert not copied


def test_the_adapter_forwards_writes_to_the_owner(monkeypatch) -> None:
    """Sustituir un símbolo en ``dashboard.services`` cambia lo que lee la aplicación."""
    monkeypatch.setattr(compat_services, "execution_support", lambda: "sustituido")
    assert execution.execution_support() == "sustituido"


def test_the_facade_exposes_no_hidden_singleton() -> None:
    assert [name for name in ("console", "journal", "store", "cfg") if hasattr(facade, name)] == []


def test_ports_declares_no_protocol_until_a_consumer_needs_one() -> None:
    assert ports.__all__ == []
    assert not [name for name in dir(ports) if name.endswith("Port")]


def test_console_config_rejects_a_relative_path() -> None:
    with pytest.raises(config.ConsoleError, match="ruta absoluta"):
        config.ConsoleConfig.from_env({config.CONSOLE_ENV: "relativo/consola"})


def test_console_config_userns_lab_requires_its_lab_config() -> None:
    with pytest.raises(config.ConsoleError, match=config.LAB_CONFIG_ENV):
        config.ConsoleConfig.from_env({config.TRANSPORT_ENV: "userns-lab"})
