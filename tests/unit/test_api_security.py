"""Controles de seguridad de la superficie HTTP, cada uno con su invariante.

Estas pruebas golpean ``create_app()`` con peticiones reales (cliente ASGI, sin red ni
privilegios) y nombran en el docstring el invariante que protegen. No prueban una ruta
concreta: prueban la puerta de admisión, el tope del cuerpo, la sesión, el servido de
ficheros y el sobre de error que valen para todo ``/api/v1``.

Amenaza de referencia: la consola escucha en loopback, pero loopback **no** aísla de un
proceso local hostil ni de una página abierta en el mismo navegador. De ahí ``Host``
(rebinding), ``Origin``+CSRF (cross-site), cookies no legibles y CORS cerrado.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from aigate.api.app import MAX_BODY_BYTES
from aigate.application.facade import Console
from aigate.application.services.sources import UPLOAD_MAX_BYTES


def _snapshot(root: Path) -> dict[str, int]:
    """Tamaño de cada fichero del almacén: dos fotos iguales ⇒ no hubo escritura."""
    return {
        str(path.relative_to(root)): path.stat().st_size
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


def _chunks(total: int, size: int = 1024 * 1024):
    """Cuerpo troceado sin longitud declarada (``Transfer-Encoding: chunked``)."""
    remaining = total
    while remaining > 0:
        step = min(size, remaining)
        yield b"x" * step
        remaining -= step


# --- tope del cuerpo ------------------------------------------------------------------


def test_a_chunked_body_over_the_limit_is_refused_while_it_is_read(
    api_client: TestClient, api_headers: dict[str, str], api_console: Console
) -> None:
    """Invariante: ningún cuerpo llega a la ruta por encima de ``MAX_BODY_BYTES``.

    Regresión del defecto del slice 2: el tope solo miraba ``Content-Length``, así que
    una petición troceada sin longitud declarada no tenía tope. El corte ocurre mientras
    se lee, con código estable y sin escribir nada.
    """
    store = Path(api_console.cfg.store_dir)
    before = _snapshot(store)

    response = api_client.post(
        "/api/v1/simulation",
        content=_chunks(MAX_BODY_BYTES + 1024 * 1024),
        headers={**api_headers, "content-type": "application/json"},
    )

    assert response.status_code == 413, response.text
    error = response.json()["error"]
    assert error["code"] == "payload_too_large"
    assert error["details"]["max_bytes"] == str(MAX_BODY_BYTES)
    assert _snapshot(store) == before, "un cuerpo rechazado no puede tocar el almacén"


def test_a_chunked_upload_without_length_is_capped_as_well(
    api_client: TestClient, api_headers: dict[str, str], api_console: Console
) -> None:
    """Invariante: el tope vale también para la subida de ficheros, troceada o no."""
    uploads = Path(api_console.cfg.console_dir) / "uploads"
    before = _snapshot(uploads) if uploads.exists() else {}

    response = api_client.post(
        "/api/v1/sources/upload",
        content=_chunks(MAX_BODY_BYTES + 1024 * 1024),
        headers={**api_headers, "content-type": "application/octet-stream"},
    )

    assert response.status_code == 413, response.text
    assert response.json()["error"]["code"] == "payload_too_large"
    assert (_snapshot(uploads) if uploads.exists() else {}) == before


def test_a_declared_body_over_the_limit_is_refused_before_reading(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    """Invariante: el tamaño declarado se cree lo justo para rechazarlo sin leerlo."""
    response = api_client.post(
        "/api/v1/simulation",
        content=b"{" + b" " * (MAX_BODY_BYTES + 1) + b"}",
        headers={**api_headers, "content-type": "application/json"},
    )

    assert response.status_code == 413
    assert response.json()["error"]["code"] == "payload_too_large"


def test_a_chunked_body_within_the_limit_still_reaches_the_route(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    """Invariante: acotar no puede romper una petición legítima sin longitud declarada."""
    response = api_client.post(
        "/api/v1/simulation",
        content=_chunks(256 * 1024),
        headers={**api_headers, "content-type": "application/json"},
    )

    assert response.status_code == 422  # JSON inválido, pero la ruta lo recibió entero
    assert response.json()["error"]["code"] == "validation_failed"


def test_the_body_cap_leaves_room_for_the_exact_upload_cap() -> None:
    """Invariante: el tope de transporte no puede adelantarse al tope exacto de subida."""
    assert MAX_BODY_BYTES > UPLOAD_MAX_BYTES, (
        "el envoltorio multipart de una subida de 5 MiB cabe en el tope del cuerpo; por "
        "encima de él la subida debe rechazarla su propio servicio, no el transporte"
    )


def test_the_body_cap_is_bounded_and_finite() -> None:
    """Invariante: el tope es un número concreto, no una configuración abierta."""
    assert 0 < MAX_BODY_BYTES <= 8 * 1024 * 1024
