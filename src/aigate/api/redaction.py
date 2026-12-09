"""Filtro de fuga: lo que nunca puede viajar al cliente.

Los errores de E/S arrastran la ruta del recurso (``…/policy/state.json``,
``…/run/agent.json``); la respuesta del helper de aplicación arrastra su token de
concurrencia y el namespace del laboratorio. Este módulo reúne la comprobación que usan
la traducción de errores de dominio y la proyección del estado del helper: un texto que
contenga una ruta absoluta, una credencial, una marca de depuración o el texto de un
error del sistema **no se publica** y se sustituye por el mensaje curado del contrato.

No sustituye al criterio: las tablas de mensajes curados (`domain_errors.CURATED`,
`routes.enforcement.STATUS_REASONS`) son el contrato; esto es la red que impide que un
mensaje nuevo, escrito sin pensar en el cliente, filtre una ruta o un secreto.
"""

from __future__ import annotations

import re

#: Ruta absoluta POSIX con dos o más segmentos (``/srv/x/y``, ``~/x/y``) o de Windows.
ABSOLUTE_PATH = re.compile(r"(?:^|[\s(\[\"'=])(?:~?/[\w.@+-]+/|[A-Za-z]:[\\/])")
#: Credenciales por nombre: el valor nunca se publica, el nombre delata el campo.
CREDENTIAL = re.compile(r"token|secret|password|credencial", re.IGNORECASE)
#: Marcas de depuración que no salen del proceso.
TRACE = ("Traceback", 'File "', "site-packages")
#: Texto de error del sistema operativo: siempre lleva la ruta del recurso.
SYSTEM = ("No such file or directory", "Permission denied", "Errno", "Is a directory")


def leaks(text: str) -> bool:
    """¿El texto contiene algo que no puede llegar al cliente?"""
    if not text:
        return False
    return bool(
        ABSOLUTE_PATH.search(text)
        or CREDENTIAL.search(text)
        or any(marker in text for marker in TRACE)
        or any(marker in text for marker in SYSTEM)
    )


def publishable(text: str) -> bool:
    """Un texto se publica si dice algo y no filtra nada."""
    return bool(text and text.strip()) and not leaks(text)


__all__ = ["leaks", "publishable"]
