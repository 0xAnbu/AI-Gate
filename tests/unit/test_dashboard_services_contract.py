"""Contrato del adaptador :mod:`aigate.dashboard.services` mientras exista la consola.

``dashboard/services.py`` era el único módulo que la presentación consumía; al mover sus casos
de uso a :mod:`aigate.application` los nombres siguen siendo el contrato. Estas pruebas
comprueban dos cosas que un refactor rompe en silencio:

* todo ``services.<nombre>`` que usan los módulos de la consola existe (si falta, la vista
  revienta en tiempo de ejecución, no al importar);
* los símbolos movidos son **el mismo objeto** que el de la capa de aplicación: no hay una
  segunda implementación conviviendo en el adaptador.
"""

from __future__ import annotations

import ast
import importlib
from pathlib import Path

import pytest

from aigate.dashboard import services

DASHBOARD = Path(__file__).resolve().parents[2] / "src" / "aigate" / "dashboard"


def _used_from_services(path: Path) -> set[str]:
    """Nombres de ``services`` que un módulo de la consola lee o importa."""
    used: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if (
            isinstance(node, ast.Attribute)
            and isinstance(node.value, ast.Name)
            and node.value.id == "services"
        ):
            used.add(node.attr)
        elif isinstance(node, ast.ImportFrom) and node.module == "services":
            used.update(alias.name for alias in node.names)
    return used


def test_every_name_the_console_uses_from_services_exists() -> None:
    missing: dict[str, list[str]] = {}
    for path in sorted(DASHBOARD.glob("*.py")):
        if path.name == "services.py":
            continue
        absent = sorted(n for n in _used_from_services(path) if not hasattr(services, n))
        if absent:
            missing[path.name] = absent
    assert not missing, f"la consola usa nombres que services ya no expone: {missing}"


MOVED = {
    "aigate.application.config": (
        "AGENT",
        "CONSOLE_ENV",
        "EXECUTION_RECORD_ENV",
        "LAB_CONFIG_ENV",
        "PIPE_CONFIG",
        "PIPE_NAME",
        "ROOT",
        "RUN_DIR_ENV",
        "SCOPE_LABELS",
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
    "aigate.application.services.sources": (
        "UPLOAD_MAX_BYTES",
        "UPLOAD_SUFFIXES",
        "LoadedSource",
        "Source",
        "available_sources",
        "inventory_rows",
        "store_upload",
    ),
    "aigate.application.services.traffic": (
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
    "aigate.application.services.operations": ("now_iso",),
    "aigate.application.services.revisions": ("ref_identity",),
}


@pytest.mark.parametrize(
    ("module_name", "names"), list(MOVED.items()), ids=lambda value: getattr(value, "__name__", "")
)
def test_reexports_are_the_application_objects_and_not_a_copy(
    module_name: str, names: tuple[str, ...]
) -> None:
    owner = importlib.import_module(module_name)
    for name in names:
        assert getattr(services, name) is getattr(owner, name), f"{name} no es el de {module_name}"


def test_writes_reach_the_module_that_owns_the_symbol(monkeypatch) -> None:
    """Sustituir un nombre re-exportado cambia el comportamiento donde se lee de verdad."""
    from aigate.application import config

    replacement = lambda cfg: {}  # noqa: E731 - doble de prueba, no código de producción
    monkeypatch.setattr(services, "capabilities", replacement)
    assert config.capabilities is replacement
