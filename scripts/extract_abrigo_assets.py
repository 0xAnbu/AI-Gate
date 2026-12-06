#!/usr/bin/env python3
"""Extrae las tres texturas originales del prototipo ``AIGate-Abrigo-v3.html`` (E8).

Uso (desde la raíz del repositorio)::

    .venv/bin/python scripts/extract_abrigo_assets.py RUTA/AIGate-Abrigo-v3.html [--check]

Las imágenes salen de las URLs ``data:`` del propio HTML, en el orden en que las declara su
CSS: ``--cloth`` (WebP), ``--rose`` (WebP) y la imagen de ``.metric:before`` (PNG). Ninguna se
genera ni se sustituye:

* ``cloth.webp`` y ``rose.webp`` se copian **byte a byte** (ya son WebP).
* El PNG de las tarjetas (3,3 MB, RGBA totalmente opaco) supera el límite de 1 MiB de
  ``check-added-large-files``; se recodifica a WebP con calidad 95 conservando dimensiones,
  encuadre y color, y se mide la diferencia de píxeles (PSNR, error máximo y medio, color medio).

Escribe los ficheros en ``src/aigate/dashboard/static/`` y el manifiesto con dimensiones,
formato y SHA-256 (original y distribuido) en ``src/aigate/dashboard/assets.json``. Con
``--check`` no escribe nada: comprueba que los ficheros del repositorio corresponden al HTML.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import math
import re
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
STATIC = ROOT / "src" / "aigate" / "dashboard" / "static"
MANIFEST = ROOT / "src" / "aigate" / "dashboard" / "assets.json"
DATA_URI = re.compile(r"data:(image/(?:webp|png));base64,([A-Za-z0-9+/=]+)")
#: (nombre en el CSS del prototipo, fichero distribuido, formato esperado del original)
SOURCES = (
    ("--cloth", "cloth.webp", "WEBP"),
    ("--rose", "rose.webp", "WEBP"),
    (".metric:before", "metric-cloth.webp", "PNG"),
)
METRIC_QUALITY = 95


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def pixel_difference(original: Image.Image, encoded: bytes) -> dict[str, float]:
    a = original.convert("RGB")
    b = Image.open(io.BytesIO(encoded)).convert("RGB")
    if a.size != b.size:
        raise SystemExit("la recodificación cambió las dimensiones")
    pa, pb = a.tobytes(), b.tobytes()
    diffs = [abs(x - y) for x, y in zip(pa, pb, strict=True)]
    mse = sum(d * d for d in diffs) / len(diffs)
    channels = len(pa) // 3

    def mean(data: bytes, channel: int) -> float:
        return round(sum(data[channel::3]) / channels, 2)

    return {
        "psnr_db": round(10 * math.log10(255**2 / mse), 2) if mse else math.inf,
        "max_abs_error": max(diffs),
        "mean_abs_error": round(sum(diffs) / len(diffs), 3),
        "mean_rgb_original": [mean(pa, c) for c in range(3)],
        "mean_rgb_distributed": [mean(pb, c) for c in range(3)],
    }


def extract(html_path: Path) -> tuple[dict[str, bytes], dict]:
    html = html_path.read_text(encoding="utf-8")
    found = DATA_URI.findall(html)
    if len(found) != len(SOURCES):
        raise SystemExit(f"se esperaban {len(SOURCES)} imágenes data: y hay {len(found)}")
    files: dict[str, bytes] = {}
    manifest: dict = {
        "source_html": html_path.name,
        "source_html_sha256": sha256(html_path.read_bytes()),
        "assets": [],
    }
    for (css_name, out_name, fmt), (mime, b64) in zip(SOURCES, found, strict=True):
        original = base64.b64decode(b64)
        image = Image.open(io.BytesIO(original))
        if image.format != fmt:
            raise SystemExit(f"{css_name}: formato {image.format}, se esperaba {fmt}")
        entry = {
            "css": css_name,
            "file": out_name,
            "original": {
                "mime": mime,
                "format": image.format,
                "size": list(image.size),
                "mode": image.mode,
                "bytes": len(original),
                "sha256": sha256(original),
            },
        }
        if fmt == "WEBP":
            data = original
            entry["treatment"] = "copia byte a byte"
        else:
            if image.mode == "RGBA" and image.getchannel("A").getextrema() != (255, 255):
                raise SystemExit(f"{css_name}: tiene transparencia; no se recodifica sin revisar")
            buffer = io.BytesIO()
            image.convert("RGB").save(buffer, "WEBP", quality=METRIC_QUALITY, method=6)
            data = buffer.getvalue()
            entry["treatment"] = (
                f"PNG RGBA opaco → WebP calidad {METRIC_QUALITY} (límite de 1 MiB del "
                "repositorio); mismas dimensiones y encuadre"
            )
            entry["difference"] = pixel_difference(image, data)
        entry["distributed"] = {"bytes": len(data), "sha256": sha256(data)}
        files[out_name] = data
        manifest["assets"].append(entry)
    return files, manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("html", type=Path)
    parser.add_argument("--check", action="store_true", help="comprobar sin escribir")
    args = parser.parse_args(argv)
    files, manifest = extract(args.html)
    if args.check:
        problems = [
            name
            for name, data in files.items()
            if not (STATIC / name).is_file() or sha256((STATIC / name).read_bytes()) != sha256(data)
        ]
        recorded = json.loads(MANIFEST.read_text(encoding="utf-8"))
        if recorded["assets"] != manifest["assets"]:
            problems.append("assets.json")
        print("ASSETS_OK" if not problems else f"ASSETS_DIFFER {problems}")
        return 0 if not problems else 1
    STATIC.mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        (STATIC / name).write_bytes(data)
    MANIFEST.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(manifest, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
