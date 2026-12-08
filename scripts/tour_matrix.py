#!/usr/bin/env python3
"""Genera la matriz de cobertura de los tutoriales (E10).

    python scripts/tour_matrix.py            # escribe docs/TOUR_COVERAGE.md
    python scripts/tour_matrix.py --check    # falla si el documento no está actualizado

La fuente de verdad es ``aigate.dashboard.tour_content``: el inventario de funcionalidades y
los ``covers`` de cada paso. El documento es solo su vista legible, así que no se edita a mano.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from aigate.dashboard import tour, tour_content  # noqa: E402
from aigate.platform import enable_utf8_stdio  # noqa: E402

OUT = ROOT / "docs" / "TOUR_COVERAGE.md"
LEVELS = {1: "Introducción", 2: "Sección", 3: "Flujo de trabajo"}


def build() -> str:
    steps_by_tour = {item["id"]: item for item in tour_content.TOURS}
    coverage: dict[str, list[tuple[str, str, str]]] = {
        item["id"]: [] for item in tour_content.INVENTORY
    }
    for item in tour_content.TOURS:
        for index, step in enumerate(item["steps"], start=1):
            for covered in step["covers"]:
                coverage[covered].append((item["id"], str(index), step["id"]))

    lines = [
        "# Matriz de cobertura de los tutoriales",
        "",
        "> Generado por `scripts/tour_matrix.py` desde `src/aigate/dashboard/tour_content.py`.",
        "> No editar a mano: cambia el contenido y vuelve a generarlo.",
        "",
        f"Tutoriales: **{len(tour_content.TOURS)}** · pasos: "
        f"**{sum(len(item['steps']) for item in tour_content.TOURS)}** · funcionalidades: "
        f"**{len(tour_content.INVENTORY)}**.",
        "",
        "| Sección | Funcionalidad | Elemento | Tutorial asociado | Paso | Estado |",
        "|---|---|---|---|---|---|",
    ]
    for item in tour_content.INVENTORY:
        found = coverage[item["id"]]
        if not found:
            lines.append(
                f"| {item['section']} | {item['control']} | `{item['element']}` | — | — | "
                "**sin cubrir** |"
            )
            continue
        tour_id, step_no, step_id = found[0]
        extra = f" (+{len(found) - 1})" if len(found) > 1 else ""
        lines.append(
            f"| {item['section']} | {item['control']} | `{item['element']}` | "
            f"`{tour_id}` ({LEVELS[steps_by_tour[tour_id]['level']]}){extra} | "
            f"{step_no} · `{step_id}` | Cubierto |"
        )
    lines += [
        "",
        "## Tutoriales",
        "",
        "| Nivel | Tutorial | Pasos | Vista | Resumen |",
        "|---|---|---|---|---|",
    ]
    for item in tour_content.TOURS:
        lines.append(
            f"| {LEVELS[item['level']]} | `{item['id']}` · {item['title']} | "
            f"{len(item['steps'])} | {item.get('view') or '—'} | {item['summary']} |"
        )
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    enable_utf8_stdio()
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="no escribe; falla si hay diferencias")
    args = parser.parse_args(argv)
    document = build()
    if args.check:
        current = OUT.read_text(encoding="utf-8") if OUT.is_file() else ""
        if current != document:
            print(f"{OUT.relative_to(ROOT)} está desactualizado: ejecuta scripts/tour_matrix.py")
            return 1
        print(f"{OUT.relative_to(ROOT)} al día")
        return 0
    OUT.write_text(document, encoding="utf-8")
    print(f"escrito {OUT.relative_to(ROOT)}")
    if tour.problems():
        print("atención: la configuración tiene problemas:", *tour.problems()[:5], sep="\n  - ")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
