"""Arranque del servidor único: API y, más adelante, el frontend compilado.

Conserva las precondiciones del contrato anterior (``python -m aigate.dashboard``):

* solo loopback;
* se niega a ejecutarse elevado salvo dentro de un sandbox ya autorizado;
* mismo puerto por defecto (8501).
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from aigate import platform
from aigate.api.security import ApiSettings, is_loopback

DEFAULT_ADDRESS = "127.0.0.1"
DEFAULT_PORT = 8501
ROOT = Path(__file__).resolve().parents[3]


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m aigate.api",
        description="Servidor local de AIGate (API versionada y consola compilada).",
    )
    parser.add_argument(
        "--address", default=DEFAULT_ADDRESS, help="dirección de escucha (loopback)"
    )
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="puerto TCP")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if not is_loopback(args.address):
        print(
            f"aigate.api: la consola solo escucha en loopback; {args.address!r} no lo es.",
            file=sys.stderr,
        )
        return 2
    if platform.elevated() and not platform.sandboxed():
        print(
            "aigate.api: no se ejecuta con privilegios administrativos. "
            "Arranca la consola como usuario ordinario.",
            file=sys.stderr,
        )
        return 2
    if not 1024 <= args.port <= 65535:
        print(f"aigate.api: puerto fuera de rango: {args.port}", file=sys.stderr)
        return 2

    import uvicorn

    from aigate.api.app import create_app

    settings = ApiSettings.local(address=args.address, port=args.port)
    dist = ROOT / "frontend" / "dist"
    uvicorn.run(
        create_app(settings, frontend_dist=dist if dist.is_dir() else None),
        host=args.address,
        port=args.port,
        log_level="info",
    )
    return 0


if __name__ == "__main__":  # pragma: no cover - entrada de proceso
    raise SystemExit(main())
