"""Servido del frontend compilado desde el mismo origen que la API.

El artefacto no es un adjunto cualquiera: si falta, está editado a mano o no
corresponde con esta versión del contrato, la consola lo dice y se niega a servir
una interfaz incoherente. El manifiesto ``aigate-build.json`` es la fuente de
verdad de lo que se compiló; recalcular sus hashes es la comprobación.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

from aigate.api.errors import ApiError

BUNDLE_FORMAT = 1
MANIFEST_NAME = "aigate-build.json"
FRONTEND_MISSING = "frontend_missing"
FRONTEND_INCOMPATIBLE = "frontend_incompatible"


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
            "No hay frontend compilado en esta instalación. "
            "Compílalo con `npm ci && npm run build` en frontend/ o usa un clon con recursos.",
            status=503,
            details={"expected": str(manifest_path.name)},
        )
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise ApiError(
            FRONTEND_INCOMPATIBLE,
            "El manifiesto del frontend es ilegible; vuelve a compilarlo.",
            status=503,
        ) from error
    if not isinstance(manifest, dict) or manifest.get("bundle_format") != BUNDLE_FORMAT:
        raise ApiError(
            FRONTEND_INCOMPATIBLE,
            "El frontend compilado usa un formato que este servidor no admite. Recompílalo.",
            status=503,
        )
    if str(manifest.get("api_version")) != api_version:
        raise ApiError(
            FRONTEND_INCOMPATIBLE,
            "El frontend compilado habla otra versión del contrato de la API. Recompílalo.",
            status=503,
            details={"expected": api_version, "found": str(manifest.get("api_version"))},
        )
    files = manifest.get("files")
    if not isinstance(files, dict) or "index.html" not in files:
        raise ApiError(
            FRONTEND_INCOMPATIBLE,
            "El manifiesto del frontend no declara sus ficheros. Recompílalo.",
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


def mount(app, root: Path, *, api_version: str = "v1", validate: bool = True) -> None:
    """Sirve el SPA en el mismo origen y resuelve la navegación de cliente.

    Nunca intercepta ``/api/``: una ruta de API inexistente sigue devolviendo el
    error del contrato, no el ``index.html``. Un fichero con extensión que no
    existe devuelve 404 en vez del SPA.
    """
    from fastapi.responses import FileResponse, HTMLResponse

    state: dict[str, object] = {"bundle": None, "error": None}

    def bundle() -> Bundle | None:
        if state["bundle"] is None and state["error"] is None:
            try:
                loaded = load_bundle(root, api_version=api_version)
                if validate:
                    problems = verify_bundle(loaded)
                    if problems:
                        state["error"] = ApiError(
                            FRONTEND_INCOMPATIBLE,
                            "El frontend compilado no coincide con su manifiesto; recompílalo.",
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

    def index() -> HTMLResponse | ApiError:
        current = bundle()
        if current is None:
            return state["error"]  # type: ignore[return-value]
        page = current.root / "index.html"
        return HTMLResponse(page.read_text(encoding="utf-8"))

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

    @app.get("/{spa_path:path}", include_in_schema=False)
    def spa(spa_path: str):
        if spa_path.startswith("api/") or spa_path in {"api", "docs", "redoc"}:
            raise ApiError("not_found", "No existe esa ruta de la API.", status=404)
        if "." in Path(spa_path).name:
            raise ApiError("not_found", "Recurso no encontrado.", status=404)
        current = bundle()
        if current is None:
            raise state["error"]  # type: ignore[misc]
        return HTMLResponse((current.root / "index.html").read_text(encoding="utf-8"))
