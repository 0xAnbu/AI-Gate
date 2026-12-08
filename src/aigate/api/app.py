"""Fábrica de la aplicación: una sola costura para todo el backend.

Toda prueba de API usa esta fábrica con dobles inyectados; nunca arranca procesos
ni necesita privilegios. Streamlit, mientras siga vivo durante la transición,
consume los mismos servicios de aplicación (:class:`aigate.application.facade.Console`).

``create_app`` es el único punto de composición: si falta el frontend compilado la
aplicación se construye igual (la API es útil sin interfaz) y la ruta estática
responde un error accionable en lugar de romper el arranque.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from pathlib import Path

from fastapi import FastAPI
from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from aigate import platform
from aigate.api.errors import (
    PAYLOAD_TOO_LARGE,
    ApiError,
    error_body,
    install_error_handlers,
)
from aigate.api.frontend import (
    FRONTEND_MISSING,
    load_bundle,
    missing_message,
    mount,
    verify_bundle,
)
from aigate.api.routes import enforcement, rules, system, traffic
from aigate.api.security import ApiSettings, SessionRegistry, check_request
from aigate.application.capabilities import Capability, capability_report
from aigate.application.config import ConsoleConfig
from aigate.application.facade import Console
from aigate.application.services.rules import RuleService
from aigate.policy.store import PolicyStore

#: Tope del cuerpo de cualquier petición: la subida de eventos (5 MiB) más su envoltorio
#: multipart. Se aplica al tamaño declarado y al número de bytes realmente recibidos.
MAX_BODY_BYTES = 6 * 1024 * 1024

SECURITY_HEADERS = {
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
    "x-frame-options": "DENY",
}


def _cookies(headers: Headers) -> dict[str, str]:
    raw = headers.get("cookie")
    if not raw:
        return {}
    jar: dict[str, str] = {}
    for chunk in raw.split(";"):
        name, separator, value = chunk.strip().partition("=")
        if separator and name:
            jar[name] = value
    return jar


class BodyLimit:
    """Tope duro al cuerpo de una petición, antes de que la ruta lo parsee.

    ``Content-Length`` es solo una promesa del cliente: una petición con
    ``Transfer-Encoding: chunked`` no declara longitud y podría cargar un cuerpo
    arbitrario en memoria. Por eso el tope se aplica dos veces —al tamaño declarado y
    al número de bytes que realmente llegan— y el cuerpo admitido se entrega a la ruta
    completo, ya acotado (el cuerpo de esta API es pequeño: JSON o una subida de 5 MiB
    que Starlette carga entera de todos modos).

    El límite no es una validación de negocio: un cuerpo mayor que
    :data:`MAX_BODY_BYTES` se corta con ``413`` sin llegar a la ruta. La subida de
    eventos tiene además su propio tope exacto, que se comprueba troceando el fichero.
    """

    def __init__(self, app: ASGIApp, limit: int = MAX_BODY_BYTES) -> None:
        self.app = app
        self.limit = limit

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        declared = Headers(scope=scope).get("content-length")
        if declared and declared.isdigit() and int(declared) > self.limit:
            await self._refuse(scope, receive, send)
            return
        body = await self._read(scope, receive, send)
        if body is None:
            return
        delivered = False

        async def replay() -> Message:
            nonlocal delivered
            if delivered:
                return await receive()
            delivered = True
            return {"type": "http.request", "body": body, "more_body": False}

        await self.app(scope, replay, send)

    async def _read(self, scope: Scope, receive: Receive, send: Send) -> bytes | None:
        """Cuerpo completo, o ``None`` si ya se contestó ``413``."""
        chunks: list[bytes] = []
        total = 0
        while True:
            message = await receive()
            if message["type"] != "http.request":
                await self._refuse(scope, receive, send)
                return None
            chunk = message.get("body", b"")
            total += len(chunk)
            if total > self.limit:
                await self._refuse(scope, receive, send)
                return None
            chunks.append(chunk)
            if not message.get("more_body", False):
                return b"".join(chunks)

    async def _refuse(self, scope: Scope, receive: Receive, send: Send) -> None:
        error = ApiError(
            PAYLOAD_TOO_LARGE,
            "El cuerpo de la petición supera el tamaño admitido.",
            status=413,
            details={"max_bytes": str(self.limit)},
        )
        await JSONResponse(
            status_code=error.status,
            content=error_body(error.code, error.message, error.fields, error.details),
        )(scope, receive, send)


class LocalRequestGuard:
    """Middleware de admisión: nombre local, origen local y CSRF en mutaciones."""

    def __init__(self, app: ASGIApp, settings: ApiSettings, sessions: SessionRegistry) -> None:
        self.app = app
        self.settings = settings
        self.sessions = sessions

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = Headers(scope=scope)
        try:
            check_request(
                self.settings,
                self.sessions,
                method=scope.get("method", "GET"),
                headers=dict(headers.items()),
                cookies=_cookies(headers),
            )
        except ApiError as error:
            payload = JSONResponse(
                status_code=error.status,
                content=error_body(error.code, error.message, error.fields, error.details),
            )
            await payload(scope, receive, send)
            return
        await self.app(scope, receive, send)


class SecurityHeaders:
    """Cabeceras defensivas en toda respuesta, también en los errores."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message: dict) -> None:
            if message["type"] == "http.response.start":
                raw = list(message.get("headers", []))
                present = {key.decode().lower() for key, _ in raw}
                for key, value in SECURITY_HEADERS.items():
                    if key not in present:
                        raw.append((key.encode(), value.encode()))
                message = {**message, "headers": raw}
            await send(message)

        await self.app(scope, receive, send_with_headers)


def _frontend_state(dist: Path | None, api_version: str) -> Callable[[], dict[str, str]]:
    """Informe de coherencia del frontend compilado, verificado una sola vez."""

    def report() -> dict[str, str]:
        if dist is None:
            return {
                "state": "missing",
                "message": missing_message(),
            }
        try:
            bundle = load_bundle(dist, api_version=api_version)
        except ApiError as error:
            return {
                "state": "missing" if error.code == FRONTEND_MISSING else "incompatible",
                "message": error.message,
            }
        problems = verify_bundle(bundle)
        if problems:
            return {"state": "incompatible", "message": "; ".join(problems[:5])}
        return {
            "state": "ok",
            "built_at": bundle.built_at,
            "api_version": bundle.api_version,
            "message": "",
        }

    return report


def create_app(
    settings: ApiSettings | None = None,
    *,
    capability_probe: dict[str, Callable[..., object]] | None = None,
    report: Callable[[], list[Capability]] | None = None,
    clock: Callable[[], float] = time.time,
    frontend_dist: Path | None = None,
    store: PolicyStore | None = None,
    console: Console | None = None,
) -> FastAPI:
    """Aplicación completa, con todas sus dependencias explícitas."""
    resolved = settings if settings is not None else ApiSettings.local()
    sessions = SessionRegistry(resolved.session_secret)
    produce = report if report is not None else (lambda: capability_report(capability_probe))
    facade = console if console is not None else Console(ConsoleConfig.from_env())
    policy = store if store is not None else facade.store

    app = FastAPI(
        title="AIGate API",
        version=resolved.version,
        docs_url=None,
        redoc_url=None,
        openapi_url=f"/api/{resolved.api_version}/openapi.json",
    )
    app.state.settings = resolved
    app.state.sessions = sessions
    app.state.capability_report = produce
    app.state.clock = clock
    app.state.platform_name = platform.name
    app.state.transport_name = lambda: facade.cfg.transport
    app.state.store = policy
    app.state.rules = RuleService(policy)
    app.state.console = facade
    app.state.monitors = traffic.MonitorCache()

    app.add_middleware(BodyLimit, limit=MAX_BODY_BYTES)
    app.add_middleware(LocalRequestGuard, settings=resolved, sessions=sessions)
    app.add_middleware(SecurityHeaders)
    install_error_handlers(app)
    app.include_router(system.router, prefix=f"/api/{resolved.api_version}")
    app.include_router(traffic.router, prefix=f"/api/{resolved.api_version}")
    app.include_router(rules.router, prefix=f"/api/{resolved.api_version}")
    app.include_router(enforcement.router, prefix=f"/api/{resolved.api_version}")
    app.state.frontend_dist = frontend_dist
    app.state.frontend_state = _frontend_state(frontend_dist, resolved.api_version)
    mount(app, frontend_dist, api_version=resolved.api_version)
    return app


def app() -> FastAPI:  # pragma: no cover - punto de entrada para servidores ASGI
    """Instancia por defecto, usada por ``python -m aigate.api``."""
    return create_app(ApiSettings.local())


__all__ = [
    "LocalRequestGuard",
    "SecurityHeaders",
    "app",
    "create_app",
]
