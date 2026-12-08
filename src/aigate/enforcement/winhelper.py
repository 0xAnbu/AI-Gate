"""Entry point del helper privilegiado de Windows: sirve el núcleo por Named Pipe.

El núcleo es el mismo que en Linux (:class:`aigate.enforcement.helper.Enforcer`); cambia el
transporte: ``sudo -n`` con JSON por ``stdin``/``stdout`` en Linux, Named Pipe aquí. Este
módulo solo hace cuatro cosas, en este orden:

1. aceptar únicamente ``--config <ruta>`` (sin argumentos libres ni comandos);
2. exigir elevación: sin token administrativo devuelve ``not_root`` y no carga nada;
3. comprobar que la configuración y los módulos privilegiados están en rutas de confianza
   (``aigate.platform.trust_problem`` con ``privileged=True``) antes de importar o leer;
4. anunciar el arranque en JSON y servir el pipe configurado
   (:func:`aigate.enforcement.winpipe.serve`) hasta que el servicio lo detenga.

Configuración por defecto: ``C:\\ProgramData\\AIGate\\enforcer.json`` (solo ``SYSTEM`` y
``Administradores`` pueden escribir ahí). El pipe se llama según ``pipe_name`` (por defecto
``aigate-enforcer``) y su ACL se construye con ``authorized_sid``.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Final

from aigate import platform
from aigate.enforcement import engine as engines
from aigate.enforcement.helper import (
    HELPER_VERSION,
    Enforcer,
    Rejected,
    _check_trusted,
    _rejection,
    load_config,
)
from aigate.enforcement.winpipe import PIPE_NAME, pipe_path, serve
from aigate.platform import enable_utf8_stdio

#: Configuración privilegiada del despliegue Windows; ``--config`` admite otra ruta.
CONFIG_PATH: Final = Path("C:/ProgramData/AIGate/enforcer.json")
#: Módulos que se sirven como helper elevado y, por tanto, no pueden ser escribibles.
PRIVILEGED_MODULES: Final = ("winpipe.py", "helper.py", "engine.py", "wfp.py")
EXIT_OK: Final = 0
EXIT_REFUSED: Final = 2
EXIT_FAILED: Final = 1


def _emit(code: str, message: str, status: int = EXIT_REFUSED) -> int:
    """Error de arranque en JSON (misma forma que el núcleo) y su código de salida."""
    payload = {"ok": False, "error": _rejection(code, message)}
    print(json.dumps(payload, ensure_ascii=False), flush=True)
    return status


def _source(argv: list[str] | None) -> Path:
    """Ruta de la configuración según argv; cualquier otra cosa es un error de uso."""
    arguments = list(sys.argv[1:] if argv is None else argv)
    if not arguments:
        return CONFIG_PATH
    if len(arguments) == 2 and arguments[0] == "--config":
        return Path(arguments[1])
    raise ValueError(f"argumentos no admitidos: {arguments} (solo --config <ruta>)")


def _trusted_modules() -> None:
    """El código elevado no puede vivir en una ruta que un usuario sin privilegios escriba."""
    base = Path(__file__).resolve().parent
    for name in PRIVILEGED_MODULES:
        path = base / name
        if path.is_file():
            _check_trusted(path, f"módulo del helper ({name})")


def main(argv: list[str] | None = None) -> int:
    """Arranca el servidor del helper. Devuelve el código de salida del proceso."""
    enable_utf8_stdio()
    try:
        source = _source(argv)
    except ValueError as error:
        return _emit("invalid_request", str(error))
    if not platform.elevated():
        return _emit("not_root", "el helper exige elevación (ejecutar como Administrador)")
    try:
        _check_trusted(source, "configuración")
        _trusted_modules()
        config = load_config(source)
        state_dir = Path(config["state_dir"])
        state_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        _check_trusted(state_dir, "directorio de estado")
        enforcer = Enforcer(config, engines.select(config))
    except (Rejected, ValueError, OSError) as error:
        code = error.code if isinstance(error, Rejected) else "invalid_request"
        return _emit(code, str(error))
    endpoint = pipe_path(config.get("pipe_name", PIPE_NAME))
    print(
        json.dumps(
            {
                "ok": True,
                "pipe": endpoint,
                "backend": enforcer.engine.backend,
                "helper_version": HELPER_VERSION,
            },
            ensure_ascii=False,
        ),
        flush=True,
    )
    try:
        serve(config, enforcer)
    except KeyboardInterrupt:  # pragma: no cover - parada del servicio real
        return EXIT_OK
    except OSError as error:  # pragma: no cover - fallo del pipe en el despliegue real
        return _emit("internal_error", f"{type(error).__name__}: {error}", EXIT_FAILED)
    return EXIT_OK
