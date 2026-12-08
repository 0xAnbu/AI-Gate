"""Fronteras arquitectónicas, comprobadas sobre los imports reales.

Estas pruebas son las que impiden que el diseño se degrade: si alguien importa
FastAPI desde el dominio, o mete lógica de negocio en una ruta, el CI falla.
"""

from __future__ import annotations

import ast
from pathlib import Path

SOURCE_ROOT = Path(__file__).resolve().parents[2] / "src"
PACKAGE_ROOT = SOURCE_ROOT / "aigate"

WEB_FRAMEWORKS = {"fastapi", "starlette", "uvicorn", "streamlit"}
DOMAIN_PACKAGES = (
    "capture",
    "features",
    "models",
    "policy",
    "enforcement",
    "execution",
    "platform",
    "application",
)
HELPER_MODULES = (
    "enforcement/helper.py",
    "enforcement/winhelper.py",
    "enforcement/winpipe.py",
    "enforcement/nft.py",
    "enforcement/wfp.py",
    "enforcement/engine_nft.py",
    "execution/cgroup.py",
    "execution/winidentity.py",
)


def _module_name(path: Path) -> str:
    relative = path.relative_to(SOURCE_ROOT).with_suffix("")
    parts = list(relative.parts)
    if parts[-1] == "__init__":
        parts.pop()
    return ".".join(parts)


def _resolve(module: str, node: ast.ImportFrom) -> str:
    """Nombre absoluto del módulo importado, resolviendo imports relativos."""
    if not node.level:
        return node.module or ""
    # ``module`` es el módulo que contiene el import; su paquete es su padre.
    base = module.split(".")
    if node.level > 1:
        base = base[: -(node.level - 1)] if len(base) > node.level else base[:1]
    prefix = ".".join(base[:-1]) if len(base) > 1 else base[0]
    return f"{prefix}.{node.module}" if node.module else prefix


def _imports(path: Path, *, include_lazy: bool = True) -> list[tuple[str, int]]:
    module = _module_name(path)
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    found: list[tuple[str, int]] = []

    def collect(node: ast.AST) -> None:
        for child in ast.iter_child_nodes(node):
            if not include_lazy and isinstance(
                child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)
            ):
                continue
            if isinstance(child, ast.Import):
                found.extend((alias.name, child.lineno) for alias in child.names)
            elif isinstance(child, ast.ImportFrom):
                resolved = _resolve(module, child)
                if resolved:
                    found.append((resolved, child.lineno))
                    for alias in child.names:
                        found.append((f"{resolved}.{alias.name}", child.lineno))
            collect(child)

    collect(tree)
    return found


def _python_files() -> list[Path]:
    return sorted(PACKAGE_ROOT.rglob("*.py"))


def _top(name: str) -> str:
    return name.split(".", 1)[0]


def test_streamlit_is_confined_to_the_compatibility_adapter() -> None:
    offenders = [
        f"{path.relative_to(SOURCE_ROOT)}:{line}"
        for path in _python_files()
        for name, line in _imports(path)
        if _top(name) == "streamlit" and not _module_name(path).startswith("aigate.dashboard")
    ]

    assert not offenders, f"Streamlit fuera de aigate.dashboard: {offenders}"


def test_domain_and_application_do_not_import_web_frameworks() -> None:
    offenders = []
    for path in _python_files():
        module = _module_name(path)
        if module.startswith("aigate.dashboard") or module.startswith("aigate.api"):
            continue
        for name, line in _imports(path):
            if _top(name) in WEB_FRAMEWORKS:
                offenders.append(f"{path.relative_to(SOURCE_ROOT)}:{line} → {name}")

    assert not offenders, f"frameworks web en dominio/aplicación: {offenders}"


def test_privileged_helper_has_no_web_dependencies() -> None:
    offenders = []
    for relative in HELPER_MODULES:
        path = PACKAGE_ROOT / relative
        assert path.is_file(), f"no existe {relative}"
        for name, line in _imports(path):
            if _top(name) in WEB_FRAMEWORKS:
                offenders.append(f"{relative}:{line} → {name}")

    assert not offenders, f"dependencias web en el helper privilegiado: {offenders}"


def test_routes_delegate_to_application_and_nothing_lower() -> None:
    """Una ruta no habla con el dominio ni con la plataforma: solo con casos de uso."""
    allowed_prefixes = ("aigate.api", "aigate.application")
    offenders = []
    for path in sorted((PACKAGE_ROOT / "api" / "routes").rglob("*.py")):
        for name, line in _imports(path):
            if not name.startswith("aigate"):
                continue
            if name.startswith(allowed_prefixes):
                continue
            offenders.append(f"{path.name}:{line} → {name}")

    assert not offenders, f"rutas con acceso directo a capas inferiores: {offenders}"


def test_application_does_not_import_the_http_layer() -> None:
    offenders = [
        f"{path.relative_to(SOURCE_ROOT)}:{line}"
        for path in (PACKAGE_ROOT / "application").rglob("*.py")
        for name, line in _imports(path)
        if name.startswith("aigate.api")
    ]

    assert not offenders, f"aplicación dependiente de la API: {offenders}"


def _internal_graph() -> dict[str, set[str]]:
    """Aristas de importación **en tiempo de importación**.

    Los imports perezosos dentro de funciones (el patrón del núcleo para cargar
    el backend de la plataforma concreta) no forman ciclos de importación y no
    cuentan aquí; sí cuentan para las pruebas de fronteras.
    """
    graph: dict[str, set[str]] = {}
    for path in _python_files():
        module = _module_name(path)
        edges = {
            name
            for name, _ in _imports(path, include_lazy=False)
            if name.startswith("aigate.") and not name.startswith(module)
        }
        graph.setdefault(module, set()).update(edges)
    return graph


def test_no_cycles_between_modules() -> None:
    graph = _internal_graph()
    state: dict[str, int] = {}
    stack: list[str] = []
    cycles: list[str] = []

    def visit(node: str) -> None:
        if state.get(node) == 2:
            return
        if state.get(node) == 1:
            origin = stack.index(node)
            cycles.append(" → ".join(stack[origin:] + [node]))
            return
        state[node] = 1
        stack.append(node)
        for neighbour in sorted(graph.get(node, ())):
            if neighbour in graph:
                visit(neighbour)
        stack.pop()
        state[node] = 2

    for module in sorted(graph):
        visit(module)

    assert not cycles, f"dependencias circulares: {cycles[:3]}"
