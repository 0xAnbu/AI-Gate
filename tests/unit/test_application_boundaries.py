"""Fronteras de la capa de aplicación: dirección de las dependencias y ciclos de import.

El objetivo del refactor es que la lógica de negocio viva en :mod:`aigate.application` y que
las interfaces (``aigate.dashboard`` hoy, ``aigate.api`` después) la consuman. Eso solo se
mantiene si la dirección queda comprobada: estas pruebas leen el AST de ``src/aigate`` —sin
importar los módulos ni depender de frameworks— y fallan cuando alguien introduce una
dependencia invertida o un ciclo de import.
"""

from __future__ import annotations

import ast
import graphlib
from pathlib import Path

SRC = Path(__file__).resolve().parents[2] / "src"
PACKAGE = "aigate"

#: Frameworks de interfaz: la capa de aplicación no puede conocerlos.
FRAMEWORKS = ("fastapi", "starlette", "streamlit", "uvicorn", "pydantic")

#: Paquetes de dominio que la aplicación sí puede importar (dominio + costura de plataforma).
DOMAIN_PACKAGES = (
    "capture",
    "enforcement",
    "execution",
    "features",
    "models",
    "platform",
    "policy",
)


def _source_files() -> dict[str, Path]:
    """Módulo importable → fichero, para todo ``src/aigate/**/*.py``."""
    modules: dict[str, Path] = {}
    for path in sorted((SRC / PACKAGE).rglob("*.py")):
        parts = list(path.relative_to(SRC).with_suffix("").parts)
        if parts[-1] == "__init__":
            parts.pop()
        modules[".".join(parts)] = path
    return modules


def _module_level_imports(path: Path) -> list[str]:
    """Nombres importados por sentencias de nivel de módulo.

    No entra en cuerpos de funciones ni de clases: un import diferido dentro de una función
    existe precisamente para romper un ciclo en tiempo de import y no es una dependencia de
    módulo.
    """
    found: list[str] = []
    pending = [ast.parse(path.read_text(encoding="utf-8"))]
    while pending:
        node = pending.pop()
        for child in ast.iter_child_nodes(node):
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                continue
            if isinstance(child, ast.Import):
                found.extend(alias.name for alias in child.names)
            elif isinstance(child, ast.ImportFrom):
                level = "." * child.level
                found.append(level + (child.module or ""))
                found.extend(
                    f"{level}{child.module + '.' if child.module else ''}{alias.name}"
                    for alias in child.names
                )
            elif isinstance(child, (ast.If, ast.Try, ast.With)):
                pending.append(child)
    return found


def _absolute_import(name: str, module: str, is_package: bool) -> str:
    """Resuelve un import relativo a partir del módulo que lo contiene."""
    if not name.startswith("."):
        return name
    level = len(name) - len(name.lstrip("."))
    base = module.split(".") if is_package else module.split(".")[:-1]
    rest = name.lstrip(".")
    head = base[: len(base) - (level - 1)]
    return ".".join([*head, *([rest] if rest else [])])


def _imports_of(module: str, path: Path) -> list[str]:
    """Imports absolutos de nivel de módulo, sin duplicados."""
    is_package = path.name == "__init__.py"
    resolved = {_absolute_import(name, module, is_package) for name in _module_level_imports(path)}
    return sorted(resolved)


def _internal(import_name: str, modules: dict[str, Path]) -> str | None:
    """Módulo interno de ``src/aigate`` al que apunta un import, si apunta a uno."""
    if import_name.split(".")[0] != PACKAGE:
        return None
    candidate = import_name
    while candidate not in modules:
        if "." not in candidate:
            return None
        candidate = candidate.rsplit(".", 1)[0]
    return candidate


def _graph() -> dict[str, set[str]]:
    modules = _source_files()
    graph = {module: set() for module in modules}
    for module, path in modules.items():
        for name in _imports_of(module, path):
            target = _internal(name, modules)
            if target is not None and target != module:
                graph[module].add(target)
    return graph


def test_application_layer_does_not_import_interfaces() -> None:
    """``application`` no conoce las interfaces ni sus frameworks (dirección correcta)."""
    modules = _source_files()
    offenders = []
    for module, path in modules.items():
        if module != "aigate.application" and not module.startswith("aigate.application."):
            continue
        for name in _imports_of(module, path):
            head = name.split(".")[0]
            if name.startswith(("aigate.api", "aigate.dashboard", "aigate.web")):
                offenders.append(f"{module} → {name}")
            elif head in FRAMEWORKS:
                offenders.append(f"{module} → {name}")
    assert not offenders, "la capa de aplicación importa interfaces o frameworks: " + ", ".join(
        offenders
    )


def test_application_layer_imports_only_domain_packages() -> None:
    """Dentro de ``aigate``, la aplicación solo depende del dominio y de sí misma."""
    allowed = {*DOMAIN_PACKAGES, "application"}
    modules = _source_files()
    offenders = []
    for module, path in modules.items():
        if module != "aigate.application" and not module.startswith("aigate.application."):
            continue
        for name in _imports_of(module, path):
            if name == PACKAGE or not name.startswith(PACKAGE + "."):
                continue
            package = name.split(".")[1]
            if package not in allowed:
                offenders.append(f"{module} → {name}")
    assert not offenders, "la aplicación importa un paquete fuera del dominio: " + ", ".join(
        offenders
    )


def test_dashboard_does_not_import_api() -> None:
    """La consola habla con los servicios de aplicación, nunca con ``aigate.api``."""
    modules = _source_files()
    offenders = [
        f"{module} → {name}"
        for module, path in modules.items()
        if module.startswith("aigate.dashboard")
        for name in _imports_of(module, path)
        if name.startswith("aigate.api")
    ]
    assert not offenders, "la consola importa la API: " + ", ".join(offenders)


def test_no_import_cycles_in_package() -> None:
    """``src/aigate`` no tiene ciclos de import a nivel de módulo."""
    graph = _graph()
    try:
        list(graphlib.TopologicalSorter(graph).static_order())
    except graphlib.CycleError as error:  # pragma: no cover - el mensaje es el diagnóstico
        raise AssertionError(f"ciclo de import: {' → '.join(error.args[1])}") from error
