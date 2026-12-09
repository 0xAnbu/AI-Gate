"""Arranque del servidor único: API versionada y consola compilada en el mismo origen.

Conserva las precondiciones del contrato anterior (``python -m aigate.dashboard``):

* solo loopback;
* se niega a ejecutarse elevado salvo dentro de un sandbox ya autorizado;
* mismo puerto por defecto (8501).

Y añade la garantía del artefacto: antes de escuchar, el proceso comprueba el manifiesto,
recalcula los hashes y detecta si las fuentes del frontend cambiaron después de compilar. Un
artefacto ausente o incoherente no se sirve: el proceso sale con un código distinto de cero y
un mensaje accionable. Un artefacto obsoleto se anuncia por ``stderr`` y se sirve igual — la
consola funciona con lo compilado, pero nadie publica una interfaz desfasada en silencio.

Los mismos códigos de salida sirven para diagnosticar la instalación sin arrancar nada::

    python -m aigate.api --check-bundle
"""

from __future__ import annotations

import argparse
import socket
import sys
from pathlib import Path

from aigate import platform
from aigate.api.frontend import (
    STATE_INCOMPATIBLE,
    STATE_MISSING,
    STATE_STALE,
    inspect_bundle,
)
from aigate.api.security import ApiSettings, is_loopback

DEFAULT_ADDRESS = "127.0.0.1"
DEFAULT_PORT = 8501
ROOT = Path(__file__).resolve().parents[3]
DEFAULT_DIST = ROOT / "frontend" / "dist"
HEALTH_PATH = "/api/v1/system/health"

#: Códigos de salida de ``--check-bundle`` y del arranque rechazado.
EXIT_MISSING = 3
EXIT_INCOMPATIBLE = 4
EXIT_STALE = 5
#: El puerto ya tiene un listener: no se mata nada ajeno, se explica y se sugiere otro puerto.
EXIT_PORT_BUSY = 6
STATE_EXIT = {
    STATE_MISSING: EXIT_MISSING,
    STATE_INCOMPATIBLE: EXIT_INCOMPATIBLE,
    STATE_STALE: EXIT_STALE,
}


def port_is_free(address: str, port: int) -> bool:
    """¿Se puede escuchar en ``address:port``? Sólo comprueba: nunca toca a quien lo ocupa."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        try:
            probe.bind((address, port))
        except OSError:
            return False
    return True


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m aigate.api",
        description="Servidor local de AIGate (API versionada y consola compilada).",
    )
    parser.add_argument(
        "--address", default=DEFAULT_ADDRESS, help="dirección de escucha (loopback)"
    )
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="puerto TCP")
    parser.add_argument(
        "--frontend-dist",
        default=str(DEFAULT_DIST),
        help="directorio del artefacto de la consola (por defecto frontend/dist)",
    )
    parser.add_argument(
        "--check-bundle",
        action="store_true",
        help=(
            "no arranca: informa del artefacto y sale con 0 (íntegro y vigente), "
            "3 (ausente), 4 (incoherente) o 5 (obsoleto)"
        ),
    )
    return parser


def report_bundle(dist: Path, api_version: str) -> int:
    """Imprime el estado del artefacto y devuelve el código de salida asociado."""
    report = inspect_bundle(dist, api_version=api_version)
    print(f"bundle: {report.state}")
    if report.api_version:
        print(f"api_version: {report.api_version}")
    if report.built_at:
        print(f"built_at: {report.built_at}")
    print(f"files: {report.files}")
    if report.message:
        print(f"reason: {report.message}", file=sys.stderr)
    for problem in report.problems:
        print(f"problem: {problem}", file=sys.stderr)
    for name in report.stale:
        print(f"stale: {name}", file=sys.stderr)
    return STATE_EXIT.get(report.state, 0)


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

    settings = ApiSettings.local(address=args.address, port=args.port)
    dist = Path(args.frontend_dist)

    if args.check_bundle:
        return report_bundle(dist, settings.api_version)

    if not port_is_free(args.address, args.port):
        print(
            f"aigate.api: el puerto {args.port} ya está ocupado por otro proceso; no lo toco. "
            f"Elige otro: python -m aigate.api --port {args.port + 1}",
            file=sys.stderr,
        )
        return EXIT_PORT_BUSY

    report = inspect_bundle(dist, api_version=settings.api_version)
    if report.state in {STATE_MISSING, STATE_INCOMPATIBLE}:
        print(f"aigate.api: {report.message}", file=sys.stderr)
        if report.problems:
            print(
                "aigate.api: el artefacto no coincide con su manifiesto "
                f"({'; '.join(report.problems)}).",
                file=sys.stderr,
            )
        print(
            "aigate.api: no arranco sin consola compilada. Recuperación: instala la versión "
            "empaquetada o reconstruye el artefacto en este checkout con 'make bundle' "
            "(requiere Node sólo para construir).",
            file=sys.stderr,
        )
        return STATE_EXIT[report.state]
    if report.state == STATE_STALE:
        print(f"aigate.api: AVISO: {report.message}", file=sys.stderr)
        for name in report.stale:
            print(f"aigate.api: AVISO: fuente más nueva que el artefacto: {name}", file=sys.stderr)

    import uvicorn

    from aigate.api.app import create_app

    print(f"aigate.api: consola en http://{args.address}:{args.port}  (salud: {HEALTH_PATH})")
    print(f"aigate.api: artefacto {report.built_at or '?'} · {report.files} ficheros verificados")
    uvicorn.run(
        create_app(settings, frontend_dist=dist),
        host=args.address,
        port=args.port,
        log_level="info",
    )
    return 0


if __name__ == "__main__":  # pragma: no cover - entrada de proceso
    raise SystemExit(main())
