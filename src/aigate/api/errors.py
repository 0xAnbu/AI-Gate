"""Errores de la API: código estable, campo afectado y mensaje accionable.

El contrato nunca expone rutas internas, estructuras del helper ni trazas. Cada
error lleva un ``code`` estable que el frontend puede traducir sin leer el
mensaje, y ``fields`` con los campos concretos que el operador debe corregir.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("aigate.api")

# Códigos estables usados por el contrato. Se amplían por responsabilidad.
HOST_NOT_ALLOWED = "host_not_allowed"
ORIGIN_NOT_ALLOWED = "origin_not_allowed"
CSRF_INVALID = "csrf_invalid"
VALIDATION_FAILED = "validation_failed"
NOT_FOUND = "not_found"
METHOD_NOT_ALLOWED = "method_not_allowed"
INTERNAL_ERROR = "internal_error"
CONFLICT = "conflict"
PRECONDITION_FAILED = "precondition_failed"
SERVICE_UNAVAILABLE = "service_unavailable"
UNSUPPORTED = "unsupported"
STALE = "stale"
PAYLOAD_TOO_LARGE = "payload_too_large"
VERIFICATION_UNAVAILABLE = "verification_unavailable"

#: Rechazos de enrutado que genera Starlette con texto en inglés: el contrato publica
#: su propio mensaje, accionable y en el idioma de la consola.
ROUTING_MESSAGES = {
    404: "No existe esa ruta en esta versión del contrato.",
    405: "Método no admitido para esta ruta.",
}


class ApiError(Exception):
    """Error de aplicación con contrato HTTP explícito."""

    def __init__(
        self,
        code: str,
        message: str,
        *,
        status: int = 400,
        fields: Mapping[str, str] | None = None,
        details: Mapping[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.fields = dict(fields or {})
        self.details = dict(details or {})


def error_body(
    code: str,
    message: str,
    fields: Mapping[str, str] | None = None,
    details: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Cuerpo de error uniforme del contrato."""
    payload: dict[str, Any] = {"code": code, "message": message}
    if fields:
        payload["fields"] = dict(fields)
    if details:
        payload["details"] = dict(details)
    return {"error": payload}


def install_error_handlers(app: FastAPI) -> None:
    """Registra los manejadores una sola vez por aplicación."""

    @app.exception_handler(ApiError)
    async def _api_error(_: Request, error: ApiError) -> JSONResponse:
        return JSONResponse(
            status_code=error.status,
            content=error_body(error.code, error.message, error.fields, error.details),
        )

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, error: RequestValidationError) -> JSONResponse:
        fields: dict[str, str] = {}
        for item in error.errors():
            location = ".".join(str(part) for part in item.get("loc", ()) if part != "body")
            fields[location or "body"] = str(item.get("msg", "valor inválido"))
        return JSONResponse(
            status_code=422,
            content=error_body(
                VALIDATION_FAILED,
                "La petición no cumple el contrato.",
                fields=fields,
            ),
        )

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, error: StarletteHTTPException) -> JSONResponse:
        code = {
            404: NOT_FOUND,
            405: METHOD_NOT_ALLOWED,
        }.get(error.status_code, INTERNAL_ERROR if error.status_code >= 500 else "http_error")
        message = ROUTING_MESSAGES.get(error.status_code) or (
            str(error.detail) if error.detail else "Petición rechazada."
        )
        return JSONResponse(
            status_code=error.status_code,
            content=error_body(code, message),
            headers=dict(error.headers or {}),
        )

    @app.exception_handler(Exception)
    async def _unexpected(request: Request, error: Exception) -> JSONResponse:
        logger.exception("error no controlado en %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content=error_body(
                INTERNAL_ERROR,
                "Error interno del servidor. Revisa el registro de la consola.",
            ),
        )
