"""El contrato OpenAPI como fuente de verdad, con instantánea versionada.

El esquema que publica la API (``create_app().openapi()``) es el contrato: lo que el
frontend consume, lo que los errores prometen y lo que el inventario de rutas fija. Para
que un cambio de contrato no pase inadvertido, el esquema vive también en el repositorio
como instantánea canónica —``openapi-v1.json``, junto a este módulo— y esta herramienta
compara las dos cosas: la aplicación real y el fichero versionado.

Comandos (solo stdlib y el propio paquete: sin Node, sin red, sin privilegios):

.. code-block:: console

    python -m aigate.api.contract          # comprueba; exit 0 si coincide, 1 si hay deriva
    python -m aigate.api.contract --update # reescribe la instantánea (revisar el diff)

La comprobación es el *gate* de contrato: forma parte de las pruebas
(``tests/unit/test_api_contract_snapshot.py``) y se puede ejecutar a mano con el intérprete
del proyecto::

    .venv/bin/python -m aigate.api.contract

La forma canónica es JSON con claves ordenadas, sangrado de dos espacios y salto de línea
final, de modo que la comparación sea textual y el diff sea legible. La instantánea se
construye con ``create_app()`` sobre un almacén temporal: comprobar el contrato nunca
escribe en el almacén del operador.

Generar tipos TypeScript a partir de esta instantánea es trabajo de T04 (no hay
``frontend/`` en esta rama): la instantánea y su comprobación son la mitad de backend de
ese traspaso.
"""

from __future__ import annotations

import argparse
import difflib
import json
import sys
import tempfile
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

SNAPSHOT_NAME = "openapi-v1.json"
#: Instantánea versionada, hermana de este módulo.
SNAPSHOT = Path(__file__).with_name(SNAPSHOT_NAME)
#: Líneas de diff que se publican cuando hay deriva (el resto ya es ruido).
DIFF_LINES = 120


def build_schema() -> dict[str, Any]:
    """Esquema OpenAPI real de la aplicación, sin tocar el almacén del operador."""
    from aigate.api.app import create_app
    from aigate.api.security import ApiSettings
    from aigate.application.config import ROOT, ConsoleConfig
    from aigate.application.facade import Console

    with tempfile.TemporaryDirectory(prefix="aigate-contract-") as raw:
        root = Path(raw)
        config = ConsoleConfig(
            root=ROOT,
            store_dir=root / "policy",
            console_dir=root / "console",
            run_dir=root / "run",
        )
        return create_app(ApiSettings.local(), console=Console(config)).openapi()


def render(schema: Mapping[str, Any]) -> str:
    """Forma canónica del contrato: claves ordenadas, dos espacios, salto final."""
    return json.dumps(schema, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def read_snapshot(path: Path | None = None) -> str:
    """Texto de la instantánea versionada (cadena vacía si aún no existe)."""
    target = SNAPSHOT if path is None else path
    return target.read_text(encoding="utf-8") if target.exists() else ""


def summarise(expected: str, actual: str) -> list[str]:
    """Qué se movió, en una línea por ruta o sección: lo primero que se lee."""
    try:
        before = json.loads(expected) if expected else {}
        after = json.loads(actual)
    except json.JSONDecodeError:
        return ["la instantánea no es JSON válido"]
    if not isinstance(before, dict) or not isinstance(after, dict):
        return ["el contrato no es un objeto JSON"]
    lines: list[str] = []
    for section in sorted(set(before) | set(after)):
        old, new = before.get(section), after.get(section)
        if old == new:
            continue
        if section == "paths" and isinstance(old, dict) and isinstance(new, dict):
            lines += [f"+ ruta {path}" for path in sorted(set(new) - set(old))]
            lines += [f"- ruta {path}" for path in sorted(set(old) - set(new))]
            lines += [
                f"~ ruta {path}" for path in sorted(set(old) & set(new)) if old[path] != new[path]
            ]
        else:
            lines.append(f"~ sección {section}")
    return lines or ["sin diferencias estructurales"]


def drift(expected: str, actual: str) -> str:
    """Resumen legible de la deriva: cambios estructurales y diff unificado."""
    diff = list(
        difflib.unified_diff(
            expected.splitlines(),
            actual.splitlines(),
            fromfile=f"{SNAPSHOT_NAME} (instantánea versionada)",
            tofile="create_app().openapi() (aplicación)",
            lineterm="",
            n=1,
        )
    )
    head = [f"  {line}" for line in summarise(expected, actual)]
    body = [f"  {line}" for line in diff[:DIFF_LINES]]
    if len(diff) > DIFF_LINES:
        body.append(f"  … {len(diff) - DIFF_LINES} líneas de diff más")
    return "\n".join(head + ["", *body])


def check(path: Path | None = None, schema: Mapping[str, Any] | None = None) -> int:
    """Compara la aplicación con la instantánea. ``0`` al día, ``1`` con deriva."""
    target = SNAPSHOT if path is None else path
    expected = read_snapshot(target)
    actual = render(build_schema() if schema is None else schema)
    if expected == actual:
        print(f"contrato al día: {target} describe create_app().openapi()")
        return 0
    print(
        f"deriva de contrato: {target} no describe lo que publica la aplicación.",
        file=sys.stderr,
    )
    print(drift(expected, actual), file=sys.stderr)
    print(
        "Si el cambio es intencionado, regenera la instantánea en el mismo commit:\n"
        "    python -m aigate.api.contract --update",
        file=sys.stderr,
    )
    return 1


def write(path: Path | None = None, schema: Mapping[str, Any] | None = None) -> int:
    """Reescribe la instantánea con el contrato actual."""
    target = SNAPSHOT if path is None else path
    target.write_text(render(build_schema() if schema is None else schema), encoding="utf-8")
    print(f"instantánea actualizada: {target}")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m aigate.api.contract",
        description="Comprueba (o regenera) la instantánea OpenAPI versionada.",
    )
    parser.add_argument(
        "--update",
        action="store_true",
        help="reescribe la instantánea con el contrato que publica la aplicación",
    )
    args = parser.parse_args(argv)
    return write() if args.update else check()


if __name__ == "__main__":  # pragma: no cover - entrada de proceso
    raise SystemExit(main())
