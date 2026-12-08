"""Exporta el contenido declarativo de los tutoriales al frontend nuevo.

Los tutoriales de E10 viven en `src/aigate/dashboard/tour_content.py` como datos
puros: inventario de funcionalidades, objetivos, clics seguros y los pasos. El
motor nuevo (React) consume los mismos datos desde JSON, de modo que la
cobertura no se reduce al cambiar de interfaz.

Qué **no** se traduce: los objetivos de la versión Streamlit apuntan a clases DOM
internas (`.st-key-*`). En React los objetivos son `data-tour-id` propios, así
que este export conserva el texto y la cobertura, y el mapa de objetivos se
reconstruye con identificadores estables en el frontend.

    .venv/bin/python scripts/export_tours.py            # escribe el JSON
    .venv/bin/python scripts/export_tours.py --check     # falla si está desfasado
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from aigate.dashboard import tour_content as content  # noqa: E402

DESTINATION = ROOT / "frontend" / "src" / "features" / "tours" / "content" / "tours.json"


def payload() -> dict:
    """Datos declarativos, sin nada que dependa de Streamlit."""
    return {
        "content_format": 1,
        "source_version": content.VERSION,
        "storage_key": content.STORAGE_KEY,
        "default_view": content.DEFAULT_VIEW,
        "intro_tour": content.INTRO_TOUR,
        "views": dict(content.VIEWS),
        "real_action_notice": content.ACCION_REAL,
        "inventory": [dict(item) for item in content.INVENTORY],
        "targets": dict(content.TARGETS),
        "safe_clicks": [
            list(click) if isinstance(click, tuple) else click for click in content.SAFE_CLICKS
        ],
        "tours": [dict(tour) for tour in content.TOURS],
    }


def render() -> str:
    return json.dumps(payload(), ensure_ascii=False, indent=2, sort_keys=False) + "\n"


def main(argv: list[str]) -> int:
    rendered = render()
    if "--check" in argv:
        if not DESTINATION.is_file():
            print(f"export_tours: falta {DESTINATION}", file=sys.stderr)
            return 1
        if DESTINATION.read_text(encoding="utf-8") != rendered:
            print(
                "export_tours: el contenido del frontend está desfasado respecto a "
                "tour_content.py; ejecuta `python scripts/export_tours.py`",
                file=sys.stderr,
            )
            return 1
        print(f"export_tours: {DESTINATION.name} al día")
        return 0
    DESTINATION.parent.mkdir(parents=True, exist_ok=True)
    DESTINATION.write_text(rendered, encoding="utf-8")
    data = payload()
    print(
        f"export_tours: {DESTINATION.relative_to(ROOT)} · "
        f"{len(data['inventory'])} funcionalidades · {len(data['tours'])} tutoriales · "
        f"{len(data['targets'])} objetivos"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
