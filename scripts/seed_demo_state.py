#!/usr/bin/env python3
"""Crea el estado local mínimo que necesitan las pruebas de integración y los arneses de navegador.

Los arneses de cliente arrancan la API real sobre una **copia del almacén demo** (`var/demo/policy`)
y la consola publica sus cargas en `var/console/uploads`. Ese estado vive en `var/`, que no se
versiona porque lo regenera `scripts/demo_walkthrough.py prepare` con `tcpdump`, `zeek` y
namespaces de usuario. En un checkout limpio (CI o un clon recién hecho) no existe, así que
estas pruebas no podrían ejecutarse.

Este script copia el **fixture versionado** de `tests/fixtures/demo/` en `var/`:

- sólo si `var/` **no** existe: es idempotente y nunca sobrescribe un estado ya preparado (el de un
  operador que ejecutó la demo real sigue mandando);
- sin datos de laboratorio ni capturas: el fixture son las reglas demo del almacén (dos revisiones
  y el borrador) y el directorio de cargas vacío;
- imprime lo que copió y sale con 0 en ambos casos.

    python scripts/seed_demo_state.py [--repo RUTA]

Uso desde el gate `e2e`/`frontend_quality` y desde el workflow pendiente, antes de las pruebas.
"""

from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

#: Marcador que separa el fixture real de los ficheros que sólo existen para versionar directorios.
KEEP = ".gitkeep"


def seed(repo: Path) -> int:
    """Copia el fixture en ``repo/var`` si ``var`` no existe. Devuelve el código de salida."""
    fixture = repo / "tests" / "fixtures" / "demo"
    target = repo / "var"
    if not fixture.is_dir():
        print(f"seed_demo_state: falta el fixture {fixture}", file=sys.stderr)
        return 2
    if target.exists():
        print(f"seed_demo_state: {target} ya existe; no se toca (estado del operador)")
        return 0

    copied: list[str] = []
    for source in sorted(fixture.rglob("*")):
        relative = source.relative_to(fixture)
        destination = target / relative
        if source.is_dir():
            destination.mkdir(parents=True, exist_ok=True)
            continue
        if source.name == KEEP:
            continue
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, destination)
        copied.append(str(relative))
    # El directorio de cargas se versiona con un marcador: aquí se re-crea sin el marcador.
    uploads = target / "console" / "uploads"
    uploads.mkdir(parents=True, exist_ok=True)

    print(f"seed_demo_state: creado {target} desde {fixture.relative_to(repo)}")
    for name in copied:
        print(f"seed_demo_state:   {name}")
    print(f"seed_demo_state: {len(copied)} ficheros · cargas en {uploads.relative_to(repo)}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--repo",
        default=str(Path(__file__).resolve().parents[1]),
        help="raíz del repositorio (por defecto, la del propio script)",
    )
    args = parser.parse_args(argv)
    return seed(Path(args.repo).resolve())


if __name__ == "__main__":
    raise SystemExit(main())
