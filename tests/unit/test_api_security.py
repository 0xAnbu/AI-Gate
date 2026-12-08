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

import json
import os
import re
from collections.abc import Iterable
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from aigate.api import security
from aigate.api.app import MAX_BODY_BYTES, create_app
from aigate.api.domain_errors import CURATED, STORE_ERROR
from aigate.api.routes.enforcement import STATUS_REASONS
from aigate.api.security import ApiSettings
from aigate.application.config import ConsoleConfig
from aigate.application.facade import Console
from aigate.application.services.sources import UPLOAD_MAX_BYTES
from aigate.enforcement.client import EnforcementUnavailable
from tests.unit.conftest import FakeHelper
from tests.unit.test_api_contract import READS
from tests.unit.test_api_frontend import build_dist

LOCAL = "http://127.0.0.1:8501"
ROOT = Path(__file__).resolve().parents[2]
#: Contenido de un fichero de eventos válido, para las pruebas de subida.
EVENTS = (ROOT / "fixtures" / "policy" / "events-lab-e7.json").read_bytes()
#: Marca que solo existe en el mensaje de un fallo interno y en el entorno de la prueba.
SECRET = "AIGATE-TEST-SECRET-9f2c"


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


def _session(client: TestClient) -> tuple[str, str]:
    """Par (cookie de sesión, token CSRF) emitido por la propia API."""
    response = client.get("/api/v1/session")
    assert response.status_code == 200, response.text
    cookie = response.headers["set-cookie"].split(";", 1)[0]
    return cookie.split("=", 1)[1], response.json()["csrf_token"]


def _mutation(client: TestClient, session_id: str, token: str, origin: str = LOCAL) -> dict:
    return {
        "origin": origin,
        "x-aigate-csrf": token,
        "cookie": f"aigate_session={session_id}",
    }


# --- escucha, nombres locales y DNS rebinding -----------------------------------------


@pytest.mark.parametrize("address", ["0.0.0.0", "192.168.1.10", "10.0.0.1", "::", "2001:db8::1"])
def test_a_non_loopback_bind_is_refused(address: str) -> None:
    """Invariante: la API no puede escuchar fuera de loopback, ni por configuración."""
    with pytest.raises(ValueError, match="loopback"):
        ApiSettings.local(address=address)


def test_the_entrypoint_refuses_a_non_loopback_address(
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Invariante: el arranque real rechaza la dirección no local antes de servir."""
    from aigate.api.__main__ import main

    assert main(["--address", "0.0.0.0"]) == 2
    assert "loopback" in capsys.readouterr().err


@pytest.mark.parametrize("host", ["127.0.0.1:8501", "localhost:8501", "[::1]:8501"])
def test_a_local_host_name_is_accepted(api_client: TestClient, host: str) -> None:
    """Invariante contrario: el nombre local (con o sin puerto) sí se atiende."""
    assert api_client.get("/api/v1/system/health", headers={"host": host}).status_code == 200


@pytest.mark.parametrize(
    "host",
    [
        "attacker.example",
        "attacker.example:8501",
        "127.0.0.1.attacker.example",
        "localhost.attacker.example",
        "127.0.0.1.nip.io",
        "127.0.0.1.nip.io:8501",
        "localtest.me",
    ],
)
def test_a_dns_rebinding_host_name_is_refused(api_client: TestClient, host: str) -> None:
    """Invariante: un dominio hostil que resuelve a 127.0.0.1 llega con su ``Host``.

    El allowlist compara el nombre, no la IP de destino: rebinding no pasa. (Un proceso
    local hostil sí puede falsificar ``Host``; esa frontera no la da el loopback.)
    """
    response = api_client.get("/api/v1/system/health", headers={"host": host})

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "host_not_allowed"


def test_a_request_without_a_host_header_is_refused(api_client: TestClient) -> None:
    """Invariante: sin nombre local no hay admisión; no se asume ``localhost``."""
    response = api_client.get("/api/v1/system/health", headers={"host": ""})

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "host_not_allowed"


def test_a_forwarded_host_never_overrides_the_real_host(api_client: TestClient) -> None:
    """Invariante: no se confía en cabeceras de proxy; solo cuenta ``Host``."""
    honest = api_client.get(
        "/api/v1/system/health",
        headers={"host": "127.0.0.1:8501", "x-forwarded-host": "attacker.example"},
    )
    dressed = api_client.get(
        "/api/v1/system/health",
        headers={"host": "attacker.example", "x-forwarded-host": "127.0.0.1:8501"},
    )

    assert honest.status_code == 200
    assert dressed.status_code == 403
    assert dressed.json()["error"]["code"] == "host_not_allowed"


# --- sesión local y CSRF --------------------------------------------------------------


def test_the_session_cookie_is_httponly_and_same_site_strict(api_client: TestClient) -> None:
    """Invariante: el script de la página no puede leer la sesión ni enviarla cross-site."""
    raw = api_client.get("/api/v1/session").headers["set-cookie"]

    lowered = raw.lower()
    assert lowered.startswith("aigate_session=")
    assert "httponly" in lowered
    assert "samesite=strict" in lowered
    assert "path=/" in lowered


@pytest.mark.parametrize(
    "origin",
    [
        None,
        "http://attacker.example",
        "https://attacker.example",
        "https://127.0.0.1.attacker.example",
        "file://",
        "null",
        "ftp://127.0.0.1",
        "http://172.16.0.1:8501",
    ],
)
def test_a_mutation_from_any_other_origin_is_refused(
    api_client: TestClient, origin: str | None
) -> None:
    """Invariante: solo la propia consola puede mutar; formularios y pestañas no.

    ``null``/``file://`` vienen de un contexto opaco y tampoco se admiten.
    """
    session_id, token = _session(api_client)
    headers = (
        _mutation(api_client, session_id, token, origin=origin)
        if origin
        else {
            "x-aigate-csrf": token,
            "cookie": f"aigate_session={session_id}",
        }
    )

    response = api_client.post("/api/v1/simulation", json={}, headers=headers)

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "origin_not_allowed"


def test_a_mutation_without_the_csrf_token_is_refused(api_client: TestClient) -> None:
    """Invariante: la cookie sola no basta; falta el HMAC que solo entrega la sesión."""
    session_id, _ = _session(api_client)

    response = api_client.post(
        "/api/v1/simulation",
        json={},
        headers={"origin": LOCAL, "cookie": f"aigate_session={session_id}"},
    )

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "csrf_invalid"


@pytest.mark.parametrize("token", ["", "0" * 64, "no-es-un-hmac", "0" * 63, "f" * 64])
def test_a_forged_csrf_token_is_refused(api_client: TestClient, token: str) -> None:
    """Invariante: el token se comprueba con ``compare_digest`` contra el HMAC real."""
    session_id, _ = _session(api_client)

    response = api_client.post(
        "/api/v1/simulation", json={}, headers=_mutation(api_client, session_id, token)
    )

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "csrf_invalid"


def test_a_csrf_token_cannot_be_replayed_with_another_session(api_client: TestClient) -> None:
    """Invariante: el token está ligado a su sesión; capturado no sirve en otra."""
    first, first_token = _session(api_client)
    second, second_token = _session(api_client)

    replayed = api_client.post(
        "/api/v1/simulation",
        json={},
        headers=_mutation(api_client, second, first_token),
    )
    honest = api_client.post(
        "/api/v1/simulation",
        json={},
        headers=_mutation(api_client, second, second_token),
    )

    assert replayed.status_code == 403
    assert replayed.json()["error"]["code"] == "csrf_invalid"
    assert honest.status_code == 200, "la sesión legítima no se ve afectada"
    assert first


def test_sessions_are_capped_and_the_oldest_one_is_evicted(api_client: TestClient) -> None:
    """Invariante: el registro de sesiones está acotado (≤64) y desaloja por antigüedad.

    Sin tope, recargar la consola en bucle haría crecer el proceso indefinidamente.
    """
    registry = api_client.app.state.sessions  # type: ignore[attr-defined]
    issued = [_session(api_client) for _ in range(security.MAX_SESSIONS + 3)]

    assert security.MAX_SESSIONS == 64
    assert sum(registry.verify(session_id, token) for session_id, token in issued) == (
        security.MAX_SESSIONS
    )
    assert not registry.verify(*issued[0]), "la más antigua ya no es válida"

    stale = api_client.post(
        "/api/v1/simulation", json={}, headers=_mutation(api_client, *issued[0])
    )
    fresh = api_client.post(
        "/api/v1/simulation", json={}, headers=_mutation(api_client, *issued[-1])
    )

    assert stale.status_code == 403
    assert stale.json()["error"]["code"] == "csrf_invalid"
    assert fresh.status_code == 200


def test_a_read_needs_no_session(api_client: TestClient) -> None:
    """Invariante: leer no exige sesión; mutar sí. La admisión no bloquea la consulta."""
    for path in ("/api/v1/system/health", "/api/v1/rules/schema", "/api/v1/sources"):
        assert api_client.get(path).status_code == 200


def test_every_mutation_of_the_contract_is_behind_the_admission_guard(
    api_client: TestClient,
) -> None:
    """Invariante: no existe una sola mutación publicada que esquive la puerta.

    Se recorre el propio contrato: cualquier operación nueva con método mutante entra en
    esta prueba sin tocar nada más.
    """
    spec = api_client.get("/api/v1/openapi.json").json()
    mutations = [
        (path, method.upper())
        for path, operations in spec["paths"].items()
        for method in operations
        if method.upper() in security.MUTATING_METHODS
    ]

    assert len(mutations) >= 15, mutations

    for path, method in mutations:
        concrete = re.sub(r"\{[^}]+\}", "x", path)
        response = api_client.request(method, concrete)
        assert response.status_code == 403, (method, path, response.text)
        assert response.json()["error"]["code"] == "origin_not_allowed", (method, path)


# --- CORS -----------------------------------------------------------------------------


def test_a_cross_origin_preflight_gets_no_permission(api_client: TestClient) -> None:
    """Invariante: no hay CORS; un preflight de otro origen no obtiene permiso."""
    response = api_client.options(
        "/api/v1/rules",
        headers={
            "origin": "http://attacker.example",
            "access-control-request-method": "POST",
            "access-control-request-headers": "content-type,x-aigate-csrf",
        },
    )

    assert not 200 <= response.status_code < 300
    assert "access-control-allow-origin" not in response.headers
    assert "access-control-allow-methods" not in response.headers
    assert "access-control-allow-credentials" not in response.headers


def test_a_cross_origin_read_gets_no_cors_header(api_client: TestClient) -> None:
    """Invariante: otra página no puede leer las respuestas aunque las pida."""
    response = api_client.get(
        "/api/v1/system/health", headers={"origin": "http://attacker.example"}
    )

    assert "access-control-allow-origin" not in response.headers


def test_no_response_wildcards_the_origin(
    api_client: TestClient, api_headers: dict[str, str]
) -> None:
    """Invariante: ni siquiera una respuesta legítima concede ``*``."""
    for path in ("/api/v1/system/health", "/api/v1/rules/draft", "/api/v1/session"):
        response = api_client.get(path, headers={"origin": "http://attacker.example"})
        assert response.headers.get("access-control-allow-origin") != "*"


# --- identificadores y ficheros -------------------------------------------------------


@pytest.mark.parametrize(
    "identifier",
    [
        "../../../../etc/passwd",
        "..%2f..%2fetc%2fpasswd",
        "%2e%2e%2f%2e%2e%2fetc%2fpasswd",
        "r0001/../../../etc/passwd",
        "....//....//etc/passwd",
        "..\\..\\windows\\win.ini",
        "/etc/passwd",
        "r0001%00.json",
    ],
)
def test_a_hostile_identifier_cannot_walk_the_filesystem(
    api_client: TestClient, api_console: Console, identifier: str
) -> None:
    """Invariante: un id de la URL es un dato; no puede salirse del almacén.

    El eco del identificador en ``details`` es legítimo (es la entrada del operador); lo
    que nunca puede aparecer es el contenido de un fichero ajeno ni una ruta del servidor.
    """
    routes = ("/api/v1/revisions/{}", "/api/v1/operations/{}")
    server_paths = (str(api_console.cfg.store_dir), str(api_console.cfg.console_dir))

    for template in routes:
        response = api_client.get(template.format(identifier))
        assert response.status_code in {400, 403, 404, 405, 422, 503}, response.text
        assert "root:x:" not in response.text
        assert "Traceback" not in response.text
        for path in server_paths:
            assert path not in response.text
        if response.status_code >= 400:
            assert response.json()["error"]["code"]


@pytest.mark.parametrize(
    "attempt",
    [
        "/assets/..%2F..%2F..%2Fetc%2Fpasswd",
        "/assets/%2e%2e%2f%2e%2e%2f%2e%2e%2fetc%2fpasswd",
        "/assets/subdir/..%2F..%2F..%2F..%2Fetc%2Fpasswd",
    ],
)
def test_a_static_path_cannot_escape_the_artifact(
    tmp_path: Path, api_console: Console, attempt: str
) -> None:
    """Invariante: el servido del artefacto no sale de su raíz (``relative_to``).

    Se usan barras codificadas: el cliente no las normaliza, así que la travesía llega al
    servidor, que la rechaza sin devolver el fichero pedido ni la ruta del artefacto.
    """
    dist = build_dist(tmp_path / "dist")
    client = TestClient(
        create_app(ApiSettings.local(), console=api_console, frontend_dist=dist), base_url=LOCAL
    )

    response = client.get(attempt)

    assert response.status_code == 404, response.text
    assert response.json()["error"]["code"] == "frontend_incompatible"
    assert "root:x:" not in response.text
    assert str(tmp_path) not in response.text


# --- subidas --------------------------------------------------------------------------


def test_the_body_cap_leaves_room_for_the_exact_upload_cap() -> None:
    """Invariante: el tope de transporte no puede adelantarse al tope exacto de subida."""
    assert MAX_BODY_BYTES > UPLOAD_MAX_BYTES, (
        "el envoltorio multipart de una subida de 5 MiB cabe en el tope del cuerpo; por "
        "encima de él la subida debe rechazarla su propio servicio, no el transporte"
    )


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


def test_an_oversized_upload_is_refused_before_storing(
    api_client: TestClient, api_headers: dict[str, str], api_console: Console
) -> None:
    """Invariante: la subida se corta troceando el fichero, antes de guardarlo."""
    uploads = Path(api_console.cfg.console_dir) / "uploads"
    before = _snapshot(uploads) if uploads.exists() else {}

    response = api_client.post(
        "/api/v1/sources/upload",
        files={"file": ("events.json", b"0" * (UPLOAD_MAX_BYTES + 1), "application/json")},
        headers=api_headers,
    )

    assert response.status_code == 413
    assert response.json()["error"]["details"]["max_bytes"] == str(UPLOAD_MAX_BYTES)
    assert (_snapshot(uploads) if uploads.exists() else {}) == before


@pytest.mark.parametrize(
    "name",
    [
        ("events.json.exe", "application/x-msdownload"),
        ("model.joblib", "application/octet-stream"),
        ("events.py", "text/x-python"),
        ("events", "application/json"),
        ("events.zip", "application/zip"),
    ],
)
def test_an_upload_of_an_unsupported_type_is_refused(
    api_client: TestClient, api_headers: dict[str, str], name: tuple[str, str]
) -> None:
    """Invariante: el tipo lo decide el servicio por contenido y sufijo, no el cliente."""
    filename, media_type = name
    response = api_client.post(
        "/api/v1/sources/upload",
        files={"file": (filename, EVENTS, media_type)},
        headers=api_headers,
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "precondition_failed"


@pytest.mark.parametrize(
    "content", [b"\x80\x04binary", b"[]", b'[{"event_id": "x", "orig_h": "no-ip"}]']
)
def test_an_upload_whose_content_is_not_events_is_refused(
    api_client: TestClient, api_headers: dict[str, str], api_console: Console, content: bytes
) -> None:
    """Invariante: un ``.json`` tampoco basta; el contenido se valida antes de publicar."""
    uploads = Path(api_console.cfg.uploads_dir)

    response = api_client.post(
        "/api/v1/sources/upload",
        files={"file": ("events.json", content, "application/json")},
        headers=api_headers,
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "precondition_failed"
    assert not uploads.exists() or not any(path.is_file() for path in uploads.iterdir())


@pytest.mark.parametrize(
    "filename", ["../../evil.json", "..\\..\\evil.json", "<script>alert(1)</script>.json"]
)
def test_a_hostile_filename_is_stored_as_data_not_as_a_path(
    api_client: TestClient, api_headers: dict[str, str], api_console: Console, filename: str
) -> None:
    """Invariante: el nombre del navegador nunca decide la ruta; el nombre es el hash."""
    response = api_client.post(
        "/api/v1/sources/upload",
        files={"file": (filename, EVENTS, "application/json")},
        headers=api_headers,
    )

    assert response.status_code == 201, response.text
    identifier = response.json()["id"]
    assert identifier.startswith("upload:")
    stored = Path(api_console.cfg.uploads_dir) / identifier.split(":", 1)[1]
    assert stored.parent.resolve() == Path(api_console.cfg.uploads_dir).resolve()
    assert stored.is_file()
    assert not (Path(api_console.cfg.console_dir).parent / "evil.json").exists()
    assert response.json()["label"].startswith("Fichero cargado")


# --- errores sanitizados --------------------------------------------------------------


def _assert_clean(text: str) -> None:
    for forbidden in ("Traceback", 'File "', "site-packages", "/home/", SECRET, "RuntimeError"):
        assert forbidden not in text, f"el error filtra {forbidden!r}"


def test_no_error_body_leaks_a_traceback_a_path_or_a_secret(
    api_client: TestClient, api_headers: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Invariante: el sobre de error no revela interioridades ni credenciales.

    Se mezclan errores de contrato (validación, 404, tipo, travesía) con un fallo
    interno real: ninguno puede publicar traza, rutas del servidor ni secretos.
    """
    monkeypatch.setenv("AIGATE_TEST_SECRET", SECRET)
    responses = [
        api_client.get("/api/v1/revisions/..%2f..%2fetc%2fpasswd"),
        api_client.get("/api/v1/operations/no-existe"),
        api_client.get("/api/v1/sources/..%2F..%2F..%2Fetc%2Fpasswd"),
        api_client.post("/api/v1/rules", json={"id": "../../x"}, headers=api_headers),
        api_client.post(
            "/api/v1/rules/validate",
            content=b"no es json",
            headers={**api_headers, "content-type": "application/json"},
        ),
        api_client.post(
            "/api/v1/sources/upload",
            files={"file": ("model.joblib", b"\x80\x04binary", "application/octet-stream")},
            headers=api_headers,
        ),
    ]

    for response in responses:
        assert response.status_code >= 400, response.text
        assert response.json()["error"]["code"]
        _assert_clean(response.text)


def test_an_internal_failure_is_sanitised_even_with_a_secret_in_the_message(
    api_settings: ApiSettings, api_console: Console, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Invariante: un 500 no publica el mensaje de la excepción, solo un aviso."""

    def boom():
        raise RuntimeError(f"fallo interno {SECRET} en /home/operador/{SECRET}.py")

    monkeypatch.setenv("AIGATE_TEST_SECRET", SECRET)
    client = TestClient(
        create_app(api_settings, console=api_console, report=boom),
        base_url=LOCAL,
        raise_server_exceptions=False,
    )

    response = client.get("/api/v1/system/capabilities")

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"
    _assert_clean(response.text)


def test_error_responses_keep_the_defensive_headers(api_client: TestClient) -> None:
    """Invariante: una respuesta de error también es una respuesta de la consola."""
    response = api_client.get("/api/v1/system/health", headers={"host": "attacker.example"})

    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert "access-control-allow-origin" not in response.headers


# --- lecturas sin efectos -------------------------------------------------------------


def test_no_read_endpoint_mutates_anything(
    helper_client: TestClient, helper_console: Console, helper
) -> None:
    """Invariante: leer no escribe, no reconcilia y no consulta al helper.

    Se recorren todas las lecturas del contrato con el almacén y el diario fotografiados
    antes y después; el doble del helper no puede recibir una sola petición.
    """
    store = Path(helper_console.cfg.store_dir)
    journal = Path(helper_console.cfg.console_dir)
    before = (_snapshot(store), _snapshot(journal))

    for path in READS:
        response = helper_client.get(path)
        assert response.status_code < 500, (path, response.text)

    after = (_snapshot(store), _snapshot(journal))
    assert after == before, "una lectura escribió en el almacén o en el diario"
    assert helper.requests == [], "una lectura consultó al helper"
    assert os.access(store, os.R_OK)


# --- el estado del helper no publica rutas ni credenciales (MEDIUM-1) -----------------

#: Marcas genéricas que no pueden aparecer en una respuesta de error.
_GENERIC_LEAKS = (
    "token",
    "secret",
    "traceback",
    'file "',
    "site-packages",
    "no such file or directory",
    "errno",
    "/home/",
)


def _mutation_headers(client: TestClient) -> dict[str, str]:
    """Cabeceras de mutación válidas para un cliente cualquiera (sesión de su propia app)."""
    session = client.get("/api/v1/session").json()
    return {
        "origin": LOCAL,
        "x-aigate-csrf": session["csrf_token"],
        "cookie": f"aigate_session={client.cookies.get('aigate_session')}",
    }


def _roots(*consoles: Console) -> tuple[str, ...]:
    """Rutas que la respuesta nunca puede nombrar: almacén, diario y ejecución."""
    return tuple(
        str(path)
        for console in consoles
        for path in (console.cfg.store_dir, console.cfg.console_dir, console.cfg.run_dir)
    )


def _leaks(text: str, roots: Iterable[str]) -> list[str]:
    lowered = text.lower()
    markers = (*_GENERIC_LEAKS, *(root.lower() for root in roots))
    return [marker for marker in markers if marker in lowered]


class _MissingAgentHelper(FakeHelper):
    """Doble que falla como falla el sistema real: el texto lleva la ruta del registro."""

    def __init__(self, record: Path) -> None:
        super().__init__()
        self.record = record

    def call(self, request: dict) -> dict:
        self.requests.append(request)
        raise EnforcementUnavailable(
            "helper_missing",
            f"[Errno 2] No such file or directory: '{self.record}'",
        )


@pytest.fixture()
def leaky_client(api_settings: ApiSettings, tmp_path: Path) -> tuple[TestClient, Console]:
    """Consola sin agente de laboratorio y con un helper que falla nombrando la ruta."""
    config = ConsoleConfig(
        root=ROOT,
        store_dir=tmp_path / "leaky" / "policy",
        console_dir=tmp_path / "leaky" / "console",
        run_dir=tmp_path / "leaky" / "run",
    )
    console = Console(config, transport=_MissingAgentHelper(config.run_dir / "agent.json"))
    app = create_app(api_settings, console=console)
    return TestClient(app, base_url=LOCAL), console


@pytest.fixture()
def corrupt_store_client(api_settings: ApiSettings, tmp_path: Path) -> tuple[TestClient, Console]:
    """Consola con el fichero de estado del almacén corrupto."""
    config = ConsoleConfig(
        root=ROOT,
        store_dir=tmp_path / "roto" / "policy",
        console_dir=tmp_path / "roto" / "console",
        run_dir=tmp_path / "roto" / "run",
    )
    console = Console(config)
    (Path(config.store_dir) / "state.json").write_text("{ esto no es json", encoding="utf-8")
    app = create_app(api_settings, console=console)
    return TestClient(app, base_url=LOCAL), console


def test_the_helper_status_never_publishes_its_token(
    helper_client: TestClient, helper_headers: dict[str, str]
) -> None:
    """MEDIUM-1: el registro del diario lleva el token del helper; el contrato no.

    El estado publica la época (identidad de la generación), nunca el objeto del token ni
    su valor, y ningún detalle de las comprobaciones arrastra texto crudo del sistema.
    """
    body = helper_client.post("/api/v1/enforcement/status/refresh", headers=helper_headers).json()

    assert "token" not in json.dumps(body)
    assert body["record"]["response"]["ok"] is True
    assert body["record"]["response"]["epoch"] == "e"
    assert body["record"]["response"]["error"] is None


def test_the_helper_status_replaces_os_text_with_a_documented_reason(
    leaky_client: tuple[TestClient, Console],
) -> None:
    """MEDIUM-1: sin ``agent.json`` el estado publica un código, no la ruta ni el erratum.

    Antes: ``identity.problem`` y ``record.error`` llevaban
    ``No such file or directory: '…/run/agent.json'``. Ahora: ``agent_record_missing`` y
    ``helper_missing`` con mensaje curado, y el texto real queda en el registro.
    """
    client, console = leaky_client
    headers = _mutation_headers(client)

    body = client.post("/api/v1/enforcement/status/refresh", headers=headers).json()

    assert body["record"]["identity"]["ok"] is False
    assert body["record"]["identity"]["reason"]["code"] == "agent_record_missing"
    assert body["record"]["reason"]["code"] == "helper_missing"
    assert body["record"]["reason"]["message"] == STATUS_REASONS["helper_missing"]
    assert body["record"]["response"] is None
    assert "agent.json" not in json.dumps(body)
    for check in body["checks"]:
        assert check["ok"] is False or check["detail"]
        assert "agent.json" not in check["detail"]
    assert _leaks(json.dumps(body), _roots(console)) == []


def test_enforcement_routes_publish_codes_not_paths_when_the_helper_is_absent(
    leaky_client: tuple[TestClient, Console],
) -> None:
    """MEDIUM-1: status, refresh, prepare y confirm nunca publican ruta ni credencial."""
    client, console = leaky_client
    headers = _mutation_headers(client)
    attempts = [
        ("status", client.get("/api/v1/enforcement/status"), {200}),
        ("refresh", client.post("/api/v1/enforcement/status/refresh", headers=headers), {200}),
        (
            "prepare",
            client.post("/api/v1/enforcement/prepare", json={"kind": "cleanup"}, headers=headers),
            {409, 422},
        ),
        (
            "confirm",
            client.post(
                "/api/v1/enforcement/confirm",
                json={"confirmation_id": "0" * 20},
                headers=headers,
            ),
            {404, 409},
        ),
        ("operations", client.get("/api/v1/operations"), {200}),
    ]
    roots = _roots(console)

    for label, response, statuses in attempts:
        assert response.status_code in statuses, (label, response.text)
        assert _leaks(response.text, roots) == [], (label, response.text)
        if response.status_code >= 400:
            assert response.json()["error"]["code"], (label, response.text)

    prepare = attempts[2][1].json()["error"]
    assert prepare["code"] == "precondition_failed"
    assert prepare["message"] == CURATED["precondition_failed"]


# --- el almacén corrupto no publica su ruta (MEDIUM-2) --------------------------------


def test_a_corrupt_policy_store_publishes_a_curated_message(
    corrupt_store_client: tuple[TestClient, Console],
) -> None:
    """MEDIUM-2: ``state.json`` corrupto da 409 con mensaje curado, no con la ruta.

    Antes: ``…/policy/state.json: ilegible: Expecting property name…``. Ahora el mismo
    código ``store_error`` con el mensaje del contrato, sin ruta ni traza.
    """
    client, console = corrupt_store_client
    roots = _roots(console)

    for path in ("/api/v1/revisions", "/api/v1/rules/draft", "/api/v1/revisions/r0001"):
        response = client.get(path)
        assert response.status_code == 409, (path, response.text)
        error = response.json()["error"]
        assert error["code"] == STORE_ERROR
        assert error["message"] == CURATED[STORE_ERROR]
        assert "state.json" not in response.text
        assert _leaks(response.text, roots) == [], (path, response.text)


# --- barrido de fugas -----------------------------------------------------------------


def test_no_error_response_leaks_a_path_a_credential_or_a_traceback(
    api_settings: ApiSettings,
    api_client: TestClient,
    api_headers: dict[str, str],
    api_console: Console,
    leaky_client: tuple[TestClient, Console],
    corrupt_store_client: tuple[TestClient, Console],
    tmp_path: Path,
) -> None:
    """Barrido: todo error alcanzable publica su código y **nada** más.

    Recorre las cuatro superficies donde se mezclan E/S y transporte —contrato de rutas,
    journal con transporte doble, helper que falla con la ruta del sistema y almacén
    corrupto— y afirma, sobre cada respuesta de error, ausencia de rutas del servidor,
    credenciales, trazas y texto del sistema operativo.
    """
    leaky, leaky_console = leaky_client
    corrupt, corrupt_console = corrupt_store_client
    helper_config = ConsoleConfig(
        root=ROOT,
        store_dir=tmp_path / "helper" / "policy",
        console_dir=tmp_path / "helper" / "console",
        run_dir=tmp_path / "helper" / "run",
    )
    helper_console = Console(helper_config, transport=FakeHelper())
    helper_client = TestClient(create_app(api_settings, console=helper_console), base_url=LOCAL)
    helper_headers = _mutation_headers(helper_client)
    leaky_headers = _mutation_headers(leaky)
    roots = _roots(api_console, helper_console, leaky_console, corrupt_console)

    attempts: list[tuple[str, TestClient, str, str, dict]] = [
        ("ruta desconocida", api_client, "GET", "/api/v1/no-existe", {}),
        ("metodo no admitido", api_client, "GET", "/api/v1/simulation", {}),
        (
            "host ajeno",
            api_client,
            "GET",
            "/api/v1/system/health",
            {"headers": {"host": "attacker.example"}},
        ),
        ("mutación sin sesión", api_client, "POST", "/api/v1/simulation", {"json": {}}),
        (
            "mutación sin origen",
            api_client,
            "POST",
            "/api/v1/simulation",
            {
                "json": {},
                "headers": {
                    "x-aigate-csrf": api_headers["x-aigate-csrf"],
                    "cookie": api_headers["cookie"],
                },
            },
        ),
        (
            "csrf ajeno",
            api_client,
            "POST",
            "/api/v1/simulation",
            {"json": {}, "headers": {**api_headers, "x-aigate-csrf": "0" * 64}},
        ),
        ("revisión desconocida", api_client, "GET", "/api/v1/revisions/r9999", {}),
        ("operación desconocida", api_client, "GET", "/api/v1/operations/" + "0" * 20, {}),
        (
            "confirmación malformada",
            api_client,
            "POST",
            "/api/v1/enforcement/confirm",
            {"json": {"confirmation_id": "x"}, "headers": api_headers},
        ),
        (
            "cuerpo no JSON",
            api_client,
            "POST",
            "/api/v1/rules/validate",
            {"content": b"no es json", "headers": api_headers},
        ),
        (
            "fuente desconocida",
            api_client,
            "POST",
            "/api/v1/traffic/monitor",
            {"json": {"source_id": "fixture:no-existe.json"}, "headers": api_headers},
        ),
        (
            "subida de tipo erróneo",
            api_client,
            "POST",
            "/api/v1/sources/upload",
            {
                "files": {"file": ("model.joblib", b"\x80\x04", "application/octet-stream")},
                "headers": api_headers,
            },
        ),
        (
            "cuerpo declarado excesivo",
            api_client,
            "POST",
            "/api/v1/simulation",
            {
                "content": b"{" + b" " * (MAX_BODY_BYTES + 1) + b"}",
                "headers": {**api_headers, "content-type": "application/json"},
            },
        ),
        ("estado del helper", helper_client, "GET", "/api/v1/enforcement/status", {}),
        (
            "refresco del helper",
            helper_client,
            "POST",
            "/api/v1/enforcement/status/refresh",
            {"headers": helper_headers},
        ),
        (
            "preparar apply sin revisión",
            helper_client,
            "POST",
            "/api/v1/enforcement/prepare",
            {"json": {"kind": "apply"}, "headers": helper_headers},
        ),
        (
            "confirmar sin preparar",
            helper_client,
            "POST",
            "/api/v1/enforcement/confirm",
            {"json": {"confirmation_id": "0" * 20}, "headers": helper_headers},
        ),
        (
            "resolver operación desconocida",
            helper_client,
            "POST",
            "/api/v1/operations/" + "0" * 20 + "/resolve",
            {"headers": helper_headers},
        ),
        (
            "verificación sin agente",
            helper_client,
            "POST",
            "/api/v1/verification",
            {"headers": helper_headers},
        ),
        ("estado sin agente", leaky, "GET", "/api/v1/enforcement/status", {}),
        (
            "refresco sin agente",
            leaky,
            "POST",
            "/api/v1/enforcement/status/refresh",
            {"headers": leaky_headers},
        ),
        (
            "preparar sin agente",
            leaky,
            "POST",
            "/api/v1/enforcement/prepare",
            {"json": {"kind": "cleanup"}, "headers": leaky_headers},
        ),
        ("almacén corrupto: revisiones", corrupt, "GET", "/api/v1/revisions", {}),
        ("almacén corrupto: borrador", corrupt, "GET", "/api/v1/rules/draft", {}),
        ("almacén corrupto: revisión", corrupt, "GET", "/api/v1/revisions/r0001", {}),
    ]

    errors = 0
    for label, client, method, path, kwargs in attempts:
        response = client.request(method, path, **kwargs)
        assert _leaks(response.text, roots) == [], (label, response.text)
        if response.status_code >= 400:
            errors += 1
            assert response.json()["error"]["code"], (label, response.text)

    assert errors >= 18, f"solo {errors} respuestas de error alcanzadas: el barrido no cubre"
