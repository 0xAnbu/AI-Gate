"""Arranque de la consola: ``python -m aigate.dashboard [--port N]`` (``make dashboard``).

Ejecuta ``streamlit run`` sobre ``app.py`` con la raíz del checkout como directorio de
trabajo, de modo que ``.streamlit/config.toml`` (loopback, XSRF/CORS, hosts permitidos,
ficheros estáticos, sin telemetría) se aplica sin importar desde dónde se invoque. Solo se
admiten direcciones de loopback: la administración remota queda fuera de E8. No requiere
privilegios, modelo, corpus privado ni helper instalado.
"""

from __future__ import annotations

import argparse
import ipaddress
import os
import sys
from pathlib import Path

from aigate import platform

APP = Path(__file__).resolve().parent / "app.py"
ROOT = Path(__file__).resolve().parents[3]
#: Nombre del privilegio administrativo en el mensaje de error, por plataforma.
_PRIVILEGED = "Administrador" if platform.WINDOWS else "root"


def command(address: str, port: int) -> list[str]:
    if not ipaddress.ip_address(address).is_loopback:
        raise SystemExit(f"la consola solo escucha en loopback, no en {address}")
    if platform.elevated() and not platform.sandboxed():
        raise SystemExit(f"la consola se ejecuta como usuario ordinario, no como {_PRIVILEGED}")
    return [
        sys.executable,
        "-m",
        "streamlit",
        "run",
        str(APP),
        "--server.address",
        address,
        "--server.port",
        str(port),
    ]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--address", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8501)
    args = parser.parse_args(argv)
    cmd = command(args.address, args.port)
    os.chdir(ROOT)
    os.execv(cmd[0], cmd)
    return 0  # pragma: no cover - execv no vuelve


if __name__ == "__main__":
    raise SystemExit(main())
