"""Genera la demostración interactiva autocontenida de la consola E8.

Lee docs/demo/aigate-e8-interactive.template.html, incrusta las texturas de
src/aigate/dashboard/static/, los iconos lineales y los fixtures públicos de
fixtures/policy/events-*.json, y escribe un único .html sin dependencias externas.

Uso: .venv/bin/python scripts/build_interactive_demo.py [--out docs/AIGate-e8-interactive.html]
"""

from __future__ import annotations

import argparse
import base64
import json
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = ROOT / "docs/demo/aigate-e8-interactive.template.html"
STATIC = ROOT / "src/aigate/dashboard/static"
FIXTURES = sorted((ROOT / "fixtures/policy").glob("events-*.json"))

# Iconos lineales 24×24 (trazo 1.8), aplicados como máscara para heredar currentColor.
ICONS = {
    "shield": "M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z M9 12l2 2 4-4",
    "activity": "M3 12h4l3-8 4 16 3-8h4",
    "rules": "M4 6h10 M4 12h16 M4 18h12 M17 4v4 M8 10v4 M15 16v4",
    "chevron": "M9 6l6 6-6 6",
    "refresh": "M20 11a8 8 0 1 0-2.3 5.7 M20 4v7h-7",
    "ban": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M5.7 5.7l12.6 12.6",
    "alert": "M12 3l10 18H2z M12 10v5 M12 18h.01",
    "log": "M6 3h9l4 4v14H6z M14 3v5h5 M9 13h7 M9 17h5",
    "upload": "M12 16V4 M7 9l5-5 5 5 M4 16v4h16v-4",
    "x": "M6 6l12 12 M18 6L6 18",
    "play": "M7 4l13 8-13 8z",
    "pause": "M8 5v14 M16 5v14",
    "plus": "M12 5v14 M5 12h14",
    "save": "M5 3h11l3 3v15H5z M8 3v5h7V3 M8 21v-7h8v7",
    "edit": "M4 20h4L19 9l-4-4L4 16z M14 6l4 4",
    "trash": "M4 7h16 M9 7V4h6v3 M6 7l1 14h10l1-14 M10 11v6 M14 11v6",
    "flask": "M9 3h6 M10 3v6L4 19a1.5 1.5 0 0 0 1.3 2h13.4a1.5 1.5 0 0 0 1.3-2L14 9V3 M7 14h10",
    "eye": "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
    "undo": "M9 14L4 9l5-5 M4 9h11a5 5 0 0 1 0 10h-3",
    "sync": "M4 12a8 8 0 0 1 14-5.3L20 9 M20 4v5h-5 M20 12a8 8 0 0 1-14 5.3L4 15 M4 20v-5h5",
    "net": "M2 9a15 15 0 0 1 20 0 M5 13a10 10 0 0 1 14 0 M8.5 16.5a5 5 0 0 1 7 0 M12 20h.01",
    "check": "M4 12l5 5L20 6",
    "history": "M3 12a9 9 0 1 0 3-6.7 M3 4v5h5 M12 7v5l3 3",
}


def data_uri(path: Path, mime: str) -> str:
    return f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode()}"


def icon_css() -> str:
    rules = []
    for name, d in ICONS.items():
        svg = (
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" '
            'stroke="black" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
            f'<path d="{d}"/></svg>'
        )
        uri = "data:image/svg+xml," + urllib.parse.quote(svg)
        rules.append(f'.ic-{name}{{-webkit-mask-image:url("{uri}");mask-image:url("{uri}")}}')
    return "\n".join(rules)


def build() -> str:
    fixtures = {path.name: path.read_text(encoding="utf-8") for path in FIXTURES}
    replacements = {
        "__CLOTH__": data_uri(STATIC / "cloth.webp", "image/webp"),
        "__ROSE__": data_uri(STATIC / "rose.webp", "image/webp"),
        "__METRIC__": data_uri(STATIC / "metric-cloth.webp", "image/webp"),
        "__ICON_CSS__": icon_css(),
        # «</» no puede aparecer dentro de <script>: se escapa en el literal JSON.
        "__FIXTURES__": json.dumps(fixtures, ensure_ascii=False).replace("</", "<\\/"),
    }
    html = TEMPLATE.read_text(encoding="utf-8")
    for key, value in replacements.items():
        if key not in html:
            raise SystemExit(f"plantilla sin el marcador {key}")
        html = html.replace(key, value)
    return html


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", default=str(ROOT / "docs/AIGate-e8-interactive.html"))
    args = parser.parse_args()
    out = Path(args.out)
    out.write_text(build(), encoding="utf-8")
    print(f"{out} ({out.stat().st_size / 1024:.0f} KiB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
