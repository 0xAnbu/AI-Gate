"""La capa de aplicación se sostiene sola: sin interfaz, sin singletons y con los mismos objetos.

Tres contratos que el desacoplamiento de #11 no puede perder:

* los casos de uso importan sin Streamlit ni FastAPI instalados (y sin importarlos de rebote);
* ``aigate.dashboard`` es solo el adaptador del comando histórico, sin lógica propia;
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


def test_the_dashboard_package_is_only_a_command_adapter() -> None:
    """Retirada la consola Streamlit, el paquete no puede volver a tener lógica."""
    import aigate.dashboard as adapter

    exported = {name for name in dir(adapter) if not name.startswith("_")}
    assert exported == set(), f"el adaptador no expone lógica propia: {exported}"
    assert adapter.__all__ == []


def test_the_legacy_command_delegates_to_the_single_server() -> None:
    """``python -m aigate.dashboard`` sigue siendo el mismo contrato, sin Streamlit."""
    import aigate.api.__main__ as api_entry
    import aigate.dashboard.__main__ as compat_entry

    assert compat_entry.main is api_entry.main
    assert compat_entry.build_parser is api_entry.build_parser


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
