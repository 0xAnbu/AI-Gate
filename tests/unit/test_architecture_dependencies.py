"""Dependencias prohibidas por capa y frontera del cliente.

Complementa ``test_application_boundaries.py`` (dirección de dependencias y ciclos) con las dos
prohibiciones que el refactor no puede permitir:

1. la capa de aplicación (``aigate.application``) y el dominio que consume no conocen frameworks de
   interfaz ni el transporte: nada de FastAPI, Starlette ni Uvicorn;
2. la consola no decide: pide las decisiones al servidor. Todo el tráfico de red del cliente pasa
   por ``frontend/src/api`` y ninguna otra capa escribe rutas ``/api/v1`` a mano.

Se lee el AST y el código fuente; no se importan los módulos ni se arranca nada.
"""

from __future__ import annotations

import ast
import importlib.util
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "src" / "aigate"
CLIENT = ROOT / "frontend" / "src"

#: Frameworks de interfaz que la lógica de negocio no puede conocer.
PROHIBITED_FRAMEWORKS = ("fastapi", "starlette", "uvicorn")

#: Paquetes del propio producto que son interfaz, no lógica: tampoco desde la aplicación.
PROHIBITED_INTERFACES = ("aigate.api",)


def _modules(relative: str) -> list[Path]:
    base = SRC / relative
    return sorted(path for path in base.rglob("*.py") if path.is_file())


def _imported_names(path: Path) -> set[str]:
    """Nombres importados en **cualquier** ámbito del fichero (módulo, función o clase)."""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module is not None:
            names.add(node.module)
            names.update(f"{node.module}.{alias.name}" for alias in node.names)
    return names


def _is_prohibited(name: str, prefixes: tuple[str, ...]) -> bool:
    return any(name == prefix or name.startswith(f"{prefix}.") for prefix in prefixes)


@pytest.mark.parametrize("path", _modules("application"), ids=lambda path: path.name)
def test_application_layer_never_imports_interface_frameworks(path: Path) -> None:
    imported = _imported_names(path)
    offending = sorted(
        name
        for name in imported
        if _is_prohibited(name, PROHIBITED_FRAMEWORKS)
        or _is_prohibited(name, PROHIBITED_INTERFACES)
    )
    assert offending == [], f"{path.relative_to(ROOT)} importa capas prohibidas: {offending}"


@pytest.mark.parametrize("relative", ["policy", "capture", "features", "models", "execution"])
def test_domain_packages_never_import_interface_frameworks(relative: str) -> None:
    for path in _modules(relative):
        imported = _imported_names(path)
        offending = sorted(name for name in imported if _is_prohibited(name, PROHIBITED_FRAMEWORKS))
        assert offending == [], (
            f"{path.relative_to(ROOT)} importa un framework de interfaz: {offending}"
        )


def _client_sources() -> list[Path]:
    """Fuentes del cliente que llegan al bundle: sin pruebas y sin el modo simulado.

    ``src/mocks`` es el modo simulado de desarrollo (excluido de producción por su propio gate) y
    habla con rutas inventadas a propósito; las pruebas pueden montar dobles de red.
    """
    return sorted(
        path
        for pattern in ("*.ts", "*.tsx")
        for path in CLIENT.rglob(pattern)
        if path.is_file()
        and not path.name.endswith((".test.ts", ".test.tsx"))
        and path.relative_to(CLIENT).parts[0] not in {"api", "mocks"}
    )


def test_no_compatibility_console_package_remains() -> None:
    """Una sola interfaz: la consola heredada y sus adaptadores no dejan segundo camino.

    El paquete de compatibilidad re-exportaba la capa de aplicación y reenviaba escrituras; con él
    fuera, cualquier reaparición sería un segundo camino a los mismos casos de uso.
    """
    assert not (SRC / "dashboard").exists(), "el paquete de la consola heredada sigue en src/"
    assert not list(SRC.rglob("_compat.py")), "queda un adaptador de compatibilidad"
    assert importlib.util.find_spec("aigate.dashboard") is None, "aigate.dashboard sigue importable"


def test_client_only_reaches_the_api_through_the_api_layer() -> None:
    """Una sola puerta al servidor: cualquier otra capa que hable HTTP a mano es una fuga."""
    offending: list[str] = []
    for path in _client_sources():
        source = path.read_text(encoding="utf-8")
        if "/api/v1" in source:
            offending.append(f"{path.relative_to(CLIENT)}: escribe una ruta /api/v1")
        if re.search(r"\bfetch\(", source) or re.search(r"\bnew XMLHttpRequest\b", source):
            offending.append(f"{path.relative_to(CLIENT)}: habla HTTP fuera de src/api")
    assert offending == [], offending


def test_client_never_reimplements_a_decision() -> None:
    """La decisión la publica el servidor: el cliente no la calcula ni la reescribe.

    Los únicos valores de acción admitidos en el cliente son los que llegan del contrato
    ``DecisionOut`` y se comparan/etiquetan en ``presentation``; un mapa de decisión propio
    (``decide``/``evaluate``/``resolve_action``) sería lógica de negocio duplicada.
    """
    forbidden_calls = ("decide(", "evaluate(", "resolveAction(")
    offending: list[str] = []
    for path in _client_sources():
        source = path.read_text(encoding="utf-8")
        for call in forbidden_calls:
            if call in source:
                offending.append(f"{path.relative_to(CLIENT)}: {call}")
    assert offending == [], offending
