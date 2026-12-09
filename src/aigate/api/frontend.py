"""Servido del frontend compilado desde el mismo origen que la API.

El artefacto no es un adjunto cualquiera: si falta, está editado a mano o no
corresponde con esta versión del contrato, la consola lo dice y se niega a servir
una interfaz incoherente. El manifiesto ``aigate-build.json`` es la fuente de
verdad de lo que se compiló; recalcular sus hashes es la comprobación.

Dos reglas del contrato de esta capa:

* los mensajes hablan al operador del despliegue, no al usuario final. Quien usa la
  consola no compila nada ni tiene por qué tener Node instalado;
* el fallback de navegación de cliente **nunca** contesta 200 con ``index.html`` a
  una ruta de API desconocida, y tampoco la secuestra: un método no admitido sobre
  una ruta de la API sigue siendo el ``405`` del contrato, no una página.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, replace
from datetime import datetime
from pathlib import Path

from starlette.routing import Match, Route, get_route_path
from starlette.types import Scope

from aigate.api.errors import ApiError

BUNDLE_FORMAT = 1
MANIFEST_NAME = "aigate-build.json"
FRONTEND_MISSING = "frontend_missing"
FRONTEND_INCOMPATIBLE = "frontend_incompatible"
#: Estados del artefacto tal como los publica ``inspect_bundle``.
STATE_OK = "ok"
STATE_STALE = "stale"
STATE_MISSING = "missing"
STATE_INCOMPATIBLE = "incompatible"
#: Ficheros y directorios de ``frontend/`` que alimentan el artefacto. Es el contrato con
#: ``frontend/scripts/build-manifest.mjs``: los dos calculan la misma huella ``sources_sha256``.
SOURCE_FILES = (
    "index.html",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "vite.config.ts",
    "scripts/build-manifest.mjs",
)
SOURCE_DIRS = ("src", "public")
STALE_MESSAGE = (
    "El artefacto de la consola está obsoleto: las fuentes del frontend cambiaron después de "
    "compilarlo. La consola sirve la versión compilada que tienes; para publicar los cambios, "
    "reconstruye el artefacto con 'make bundle' (requiere Node) y vuelve a arrancar."
)
#: Primeros segmentos que pertenecen a la API/documentación, nunca al SPA.
RESERVED_PREFIXES = frozenset({"api", "docs", "redoc"})

#: Mensaje para quien administra el despliegue, no para quien usa la consola.
MISSING_MESSAGE = (
    "Esta instalación no incluye la consola compilada: falta el artefacto de la interfaz. "
    "La API sigue disponible. Instala la versión empaquetada de AIGate (o su artefacto de "
    "consola) para servir la interfaz."
)
INCOMPATIBLE_MESSAGE = (
    "El artefacto de la consola no corresponde a esta versión del servidor. "
    "Instala la versión empaquetada de AIGate que acompaña a este servidor."
)


def missing_message() -> str:
    """Motivo publicado cuando el proceso no tiene artefacto que servir."""
    return MISSING_MESSAGE


@dataclass(frozen=True)
class Bundle:
    """Artefacto compilado validado."""

    root: Path
    manifest: dict

    @property
    def files(self) -> dict[str, str]:
        return {str(name): value for name, value in self.manifest.get("files", {}).items()}

    @property
    def built_at(self) -> str:
        return str(self.manifest.get("built_at", ""))

    @property
    def api_version(self) -> str:
        return str(self.manifest.get("api_version", ""))


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 256), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_bundle(root: Path, *, api_version: str = "v1") -> Bundle:
    """Carga y valida el bundle. Lanza ``ApiError`` accionable si no sirve."""
    manifest_path = root / MANIFEST_NAME
    if not root.is_dir() or not manifest_path.is_file():
        raise ApiError(
            FRONTEND_MISSING,
            MISSING_MESSAGE,
            status=503,
            details={"expected": str(manifest_path.name)},
        )
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise ApiError(
            FRONTEND_INCOMPATIBLE,
            "El manifiesto de la consola es ilegible. " + INCOMPATIBLE_MESSAGE,
            status=503,
        ) from error
    if not isinstance(manifest, dict) or manifest.get("bundle_format") != BUNDLE_FORMAT:
        raise ApiError(
            FRONTEND_INCOMPATIBLE,
            "El artefacto de la consola usa un formato que este servidor no admite. "
            + INCOMPATIBLE_MESSAGE,
            status=503,
        )
    if str(manifest.get("api_version")) != api_version:
        raise ApiError(
            FRONTEND_INCOMPATIBLE,
            "El artefacto de la consola habla otra versión del contrato de la API. "
            + INCOMPATIBLE_MESSAGE,
            status=503,
            details={"expected": api_version, "found": str(manifest.get("api_version"))},
        )
    files = manifest.get("files")
    if not isinstance(files, dict) or "index.html" not in files:
        raise ApiError(
            FRONTEND_INCOMPATIBLE,
            "El manifiesto de la consola no declara sus ficheros. " + INCOMPATIBLE_MESSAGE,
            status=503,
        )
    return Bundle(root=root, manifest=manifest)


def verify_bundle(bundle: Bundle) -> list[str]:
    """Recalcula hashes: devuelve la lista de problemas (vacía si es coherente)."""
    problems: list[str] = []
    declared = bundle.files
    for relative, expected in sorted(declared.items()):
        path = bundle.root / relative
        if not path.is_file():
            problems.append(f"falta {relative}")
            continue
        if _sha256(path) != expected:
            problems.append(f"hash distinto en {relative}")
    for path in sorted(bundle.root.rglob("*")):
        if not path.is_file() or path.name == MANIFEST_NAME:
            continue
        relative = path.relative_to(bundle.root).as_posix()
        if relative not in declared:
            problems.append(f"no declarado en el manifiesto: {relative}")
    return problems


def resolve_asset(bundle: Bundle, relative: str) -> Path | None:
    """Ruta de un fichero del bundle, sin permitir salir de su raíz."""
    candidate = (bundle.root / relative).resolve()
    try:
        candidate.relative_to(bundle.root.resolve())
    except ValueError:
        return None
    return candidate if candidate.is_file() else None


def is_reserved(path: str) -> bool:
    """¿La ruta pertenece a la API o a su documentación?"""
    first = path.strip("/").split("/", 1)[0].lower()
    return first in RESERVED_PREFIXES


def source_files(root: Path) -> list[tuple[str, Path]]:
    """Ficheros de ``frontend/`` que producen el artefacto, en orden estable."""
    found: list[tuple[str, Path]] = []
    for name in SOURCE_FILES:
        path = root / name
        if path.is_file():
            found.append((name, path))
    for name in SOURCE_DIRS:
        base = root / name
        if not base.is_dir():
            continue
        for path in base.rglob("*"):
            if path.is_file():
                found.append((path.relative_to(root).as_posix(), path))
    found.sort(key=lambda item: item[0])
    return found


def sources_digest(root: Path) -> str:
    """Huella del árbol de fuentes del frontend.

    Misma receta que ``build-manifest.mjs``: se recorre la lista estable de ficheros y se
    acumula ``<ruta relativa>\\0<sha256 del contenido>\\n``.
    """
    digest = hashlib.sha256()
    for relative, path in source_files(root):
        digest.update(relative.encode("utf-8") + b"\0")
        digest.update(_sha256(path).encode("ascii") + b"\n")
    return digest.hexdigest()


def changed_sources(root: Path, declared: dict[str, str]) -> list[str]:
    """Fuentes declaradas en el manifiesto que faltan o ya no coinciden con su hash."""
    changed: list[str] = []
    for relative, expected in sorted(declared.items()):
        path = root / relative
        if not path.is_file():
            changed.append(f"{relative} (falta)")
            continue
        if _sha256(path) != expected:
            changed.append(relative)
    return changed


def _declared_sources(manifest: dict) -> dict[str, str] | None:
    """Hashes de fuente declarados por el manifiesto, si los trae."""
    declared = manifest.get("sources")
    if not isinstance(declared, dict) or not declared:
        return None
    return {str(name): str(value) for name, value in declared.items()}


def _built_epoch(built_at: str) -> float | None:
    """Instante de ``built_at`` como ``epoch``; ``None`` si no es una fecha válida."""
    text = built_at.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(text).timestamp()
    except ValueError:
        return None


def stale_sources(root: Path, built_at: str) -> list[str]:
    """Fuentes modificadas después de compilar (evidencia para el operador)."""
    epoch = _built_epoch(built_at)
    if epoch is None:
        return []
    stale: list[str] = []
    for relative, path in source_files(root):
        try:
            if path.stat().st_mtime > epoch:
                stale.append(relative)
        except OSError:
            continue
    return stale


@dataclass(frozen=True)
class BundleReport:
    """Estado del artefacto para quien administra el despliegue."""

    state: str
    message: str = ""
    built_at: str = ""
    api_version: str = ""
    files: int = 0
    problems: tuple[str, ...] = ()
    stale: tuple[str, ...] = ()

    @property
    def ok(self) -> bool:
        return self.state == STATE_OK


def inspect_bundle(
    root: Path | None,
    *,
    api_version: str = "v1",
    source_root: Path | None = None,
    require_current: bool = True,
) -> BundleReport:
    """Comprueba integridad (manifiesto ↔ ficheros) y vigencia (fuente ↔ ``built_at``).

    ``source_root`` es el directorio ``frontend/`` del checkout; por defecto, el padre del
    artefacto. Una instalación empaquetada no trae fuentes: sin árbol de fuentes no se puede
    juzgar la vigencia y el informe se queda en la integridad.
    """
    if root is None:
        return BundleReport(STATE_MISSING, MISSING_MESSAGE)
    try:
        bundle = load_bundle(root, api_version=api_version)
    except ApiError as error:
        state = STATE_MISSING if error.code == FRONTEND_MISSING else STATE_INCOMPATIBLE
        return BundleReport(state, error.message)
    reported = BundleReport(
        state=STATE_OK,
        built_at=bundle.built_at,
        api_version=bundle.api_version,
        files=len(bundle.files),
    )
    problems = verify_bundle(bundle)
    if problems:
        return replace(
            reported,
            state=STATE_INCOMPATIBLE,
            message="El artefacto de la consola no coincide con su manifiesto. "
            + INCOMPATIBLE_MESSAGE,
            problems=tuple(problems[:5]),
        )
    if not require_current:
        return reported
    sources = source_root if source_root is not None else root.parent
    if not sources.is_dir() or not source_files(sources):
        return reported
    declared = _declared_sources(bundle.manifest)
    expected = bundle.manifest.get("sources_sha256")
    current = sources_digest(sources)
    if declared is not None:
        stale = changed_sources(sources, declared)
        # Un fichero nuevo —o borrado— en el árbol de fuentes cambia el artefacto que se compiló
        # aunque todos los declarados sigan intactos: la huella agregada lo delata, y el listado
        # dice cuál. Sin esto, añadir un componente sin reconstruir pasaba por «vigente».
        added = {name for name, _ in source_files(sources)} - set(declared)
        stale += [f"{name} (nueva, no declarada en el manifiesto)" for name in sorted(added)]
        if isinstance(expected, str) and expected and current != expected and not stale:
            stale = ["(huella de fuentes distinta)"]
    elif isinstance(expected, str) and expected:
        # Manifiesto sin hashes por fuente: la huella agregada sigue detectando altas y cambios.
        stale = [] if current == expected else ["(huella de fuentes distinta)"]
    else:
        # Manifiesto anterior a cualquier huella: solo se puede mirar la fecha.
        stale = stale_sources(sources, bundle.built_at)
    if not stale:
        return reported
    return replace(reported, state=STATE_STALE, message=STALE_MESSAGE, stale=tuple(stale[:5]))


class SpaRoute(Route):
    """Ruta de navegación del cliente, fuera del espacio de nombres de la API.

    El comodín del SPA no puede participar en el emparejamiento de las rutas de la
    API: Starlette resuelve el método después de elegir la ruta, así que un ``GET``
    sobre una ruta que solo admite ``POST`` casaba con el comodín y se contestaba
    ``404`` en lugar del ``405`` que el contrato publica. Descartarla en
    ``matches`` —y no dentro del manejador— devuelve esa decisión a Starlette.

    Quedan fuera las rutas reservadas (``api``, ``docs``, ``redoc``) y cualquier
    ruta cuyo último segmento tenga extensión: un fichero inexistente es 404, nunca
    una página.
    """

    def matches(self, scope: Scope) -> tuple[Match, Scope]:
        match, child_scope = super().matches(scope)
        if match == Match.NONE:
            return match, child_scope
        path = get_route_path(scope)
        if is_reserved(path) or "." in path.rstrip("/").rsplit("/", 1)[-1]:
            return Match.NONE, {}
        return match, child_scope


def mount(app, root: Path | None, *, api_version: str = "v1", validate: bool = True) -> None:
    """Sirve el SPA en el mismo origen y resuelve la navegación de cliente.

    Con ``root`` ausente el proceso no tiene artefacto: las rutas de interfaz
    contestan 503 con un motivo accionable y la API sigue funcionando. Nunca
    intercepta ``/api/``, ni siquiera cuando el artefacto falta; un fichero con
    extensión que no existe devuelve 404 en vez del SPA, y un método no admitido
    sobre una ruta conocida de la API conserva su ``405``.
    """
    from fastapi.responses import FileResponse, HTMLResponse

    state: dict[str, object] = {"bundle": None, "error": None}

    def missing() -> ApiError:
        return ApiError(FRONTEND_MISSING, MISSING_MESSAGE, status=503)

    def bundle() -> Bundle | None:
        if root is None:
            state["error"] = missing()
            return None
        if state["bundle"] is None and state["error"] is None:
            try:
                loaded = load_bundle(root, api_version=api_version)
                if validate:
                    problems = verify_bundle(loaded)
                    if problems:
                        state["error"] = ApiError(
                            FRONTEND_INCOMPATIBLE,
                            "El artefacto de la consola no coincide con su manifiesto. "
                            + INCOMPATIBLE_MESSAGE,
                            status=503,
                            details={"problems": "; ".join(problems[:5])},
                        )
                        return None
                state["bundle"] = loaded
            except ApiError as error:
                state["error"] = error
                return None
        if state["error"] is not None:
            return None
        return state["bundle"]  # type: ignore[return-value]

    def index() -> HTMLResponse:
        current = bundle()
        if current is None:
            raise state["error"]  # type: ignore[misc]
        return HTMLResponse((current.root / "index.html").read_text(encoding="utf-8"))

    @app.get("/aigate-build.json", include_in_schema=False)
    def manifest():
        current = bundle()
        if current is None:
            raise state["error"]  # type: ignore[misc]
        return current.manifest

    @app.get("/assets/{asset_path:path}", include_in_schema=False)
    def asset(asset_path: str):
        current = bundle()
        if current is None:
            raise state["error"]  # type: ignore[misc]
        found = resolve_asset(current, f"assets/{asset_path}")
        if found is None:
            raise ApiError(FRONTEND_INCOMPATIBLE, "Recurso no encontrado.", status=404)
        return FileResponse(found)

    app.router.routes.append(
        SpaRoute(
            "/{spa_path:path}",
            lambda _request: index(),
            methods=["GET"],
            include_in_schema=False,
        )
    )
