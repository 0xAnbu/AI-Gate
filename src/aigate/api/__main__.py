"""Arranque del servidor único: API versionada y consola compilada en el mismo origen.

Conserva las precondiciones del contrato anterior (``python -m aigate.dashboard``):

* solo loopback;
* se niega a ejecutarse elevado salvo dentro de un sandbox ya autorizado;
* mismo puerto por defecto (8501).

Y añade la garantía del artefacto: antes de escuchar, el proceso comprueba el manifiesto,
recalcula los hashes y detecta si las fuentes del frontend cambiaron después de compilar.
Un artefacto **incoherente** (hashes, formato o `api_version` que no cuadran) no se sirve: el
proceso sale con código 4 y un mensaje accionable. Uno **ausente** conserva el contrato heredado
de la API —sigue siendo útil sin interfaz— así que arranca sólo la API, avisa por ``stderr`` y
las rutas de la consola contestan ``503 frontend_missing`` con el motivo para quien administra el
despliegue; es el launcher (``bash linux-launcher.sh``) el que se niega a arrancar sin consola.
Un artefacto **obsoleto** se anuncia por ``stderr`` y se sirve igual — la consola funciona con lo
compilado, pero nadie publica una interfaz desfasada en silencio.

Los mismos códigos de salida sirven para diagnosticar la instalación sin arrancar nada (y sin
depender de la elevación, porque solo leen ficheros)::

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
    """¿Se puede escuchar en ``address:port``? Sólo comprueba: nunca toca a quien lo ocupa.

    La sonda usa la familia de la dirección pedida: ``::1`` y ``127.0.0.1`` son sockets
    distintos, así que un puerto libre en IPv6 no lo ocupa un listener IPv4 (ni al revés) y
    sondear la familia equivocada diría «ocupado» sobre un puerto libre.
    """
    family = socket.AF_INET6 if ":" in address else socket.AF_INET
    with socket.socket(family, socket.SOCK_STREAM) as probe:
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
    if not 1024 <= args.port <= 65535:
        print(f"aigate.api: puerto fuera de rango: {args.port}", file=sys.stderr)
        return 2

    settings = ApiSettings.local(address=args.address, port=args.port)
    dist = Path(args.frontend_dist)

    # Diagnóstico puro: no escucha ni escribe nada, así que no lo condiciona la elevación
    # (los runners de CI y `sudo -E` también necesitan poder preguntar por el artefacto).
    if args.check_bundle:
        return report_bundle(dist, settings.api_version)

    if platform.elevated() and not platform.sandboxed():
        print(
            "aigate.api: no se ejecuta con privilegios administrativos. "
            "Arranca la consola como usuario ordinario.",
            file=sys.stderr,
        )
        return 2

    if not port_is_free(args.address, args.port):
        print(
            f"aigate.api: el puerto {args.port} ya está ocupado por otro proceso; no lo toco. "
            f"Elige otro: python -m aigate.api --port {args.port + 1}",
            file=sys.stderr,
        )
        return EXIT_PORT_BUSY

    report = inspect_bundle(dist, api_version=settings.api_version)
    if report.state == STATE_INCOMPATIBLE:
        print(f"aigate.api: {report.message}", file=sys.stderr)
        if report.problems:
            print(
                "aigate.api: el artefacto no coincide con su manifiesto "
                f"({'; '.join(report.problems)}).",
                file=sys.stderr,
            )
        print(
            "aigate.api: no sirvo un artefacto incoherente. Recuperación: reconstruye el "
            "artefacto con 'make bundle' o instala la versión empaquetada que acompaña a este "
            "servidor (Node sólo hace falta para construir).",
            file=sys.stderr,
        )
        return EXIT_INCOMPATIBLE
    served: Path | None = dist
    if report.state == STATE_MISSING:
        # Contrato heredado de la API: sin interfaz compilada la API sigue siendo útil, y las
        # rutas de la consola contestan 503 con un motivo para quien administra el despliegue.
        # Quien arranca la consola de un usuario final es el launcher, y ése sí se niega.
        served = None
        print(f"aigate.api: {report.message}", file=sys.stderr)
        print(
            "aigate.api: AVISO: arranco sólo la API (/api/v1). Sin artefacto no hay consola. "
            "Para servirla: 'make bundle' (requiere Node sólo para construir) o la versión "
            "empaquetada de AIGate.",
            file=sys.stderr,
        )
    if report.state == STATE_STALE:
        print(f"aigate.api: AVISO: {report.message}", file=sys.stderr)
        for name in report.stale:
            print(f"aigate.api: AVISO: fuente más nueva que el artefacto: {name}", file=sys.stderr)

    import uvicorn

    from aigate.api.app import create_app

    print(f"aigate.api: consola en http://{args.address}:{args.port}  (salud: {HEALTH_PATH})")
    if served is None:
        print("aigate.api: interfaz no disponible (sin artefacto); la API responde en /api/v1")
    else:
        print(
            f"aigate.api: artefacto {report.built_at or '?'} · {report.files} ficheros verificados"
        )
    uvicorn.run(
        create_app(settings, frontend_dist=served),
        host=args.address,
        port=args.port,
        log_level="info",
    )
    return 0


if __name__ == "__main__":  # pragma: no cover - entrada de proceso
    raise SystemExit(main())
