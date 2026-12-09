"""Rutas de sistema: salud, capacidades y sesión local.

Lectura ≠ mutación: consultar salud o capacidades no reconcilia nada ni toca el
helper. El refresco de estado es siempre un endpoint explícito de su
responsabilidad (``POST /enforcement/refresh``).
"""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Request, Response

from aigate.api.schemas.system import (
    CapabilitiesResponse,
    CapabilityItem,
    FrontendState,
    HealthResponse,
    SessionResponse,
)
from aigate.api.security import CSRF_HEADER, SESSION_COOKIE, session_cookie_flags

router = APIRouter(tags=["system"])


@router.get("/system/health", response_model=HealthResponse)
def health(request: Request) -> HealthResponse:
    """Identidad y vitalidad de la instancia. Nunca toca el helper."""
    settings = request.app.state.settings
    started = datetime.fromtimestamp(settings.started_at, tz=UTC)
    payload = request.app.state.clock()
    return HealthResponse(
        instance_id=settings.instance_id,
        version=settings.version,
        api_version=settings.api_version,
        started_at=started.isoformat().replace("+00:00", "Z"),
        uptime_seconds=max(0.0, payload - settings.started_at),
        frontend=FrontendState(**request.app.state.frontend_state()),
    )


@router.get("/system/capabilities", response_model=CapabilitiesResponse)
def capabilities(request: Request) -> CapabilitiesResponse:
    """Qué puede hacer esta máquina, con los cinco estados del mandato."""
    report = request.app.state.capability_report()
    return CapabilitiesResponse(
        platform=request.app.state.platform_name(),
        transport=request.app.state.transport_name(),
        capabilities=[
            CapabilityItem(
                name=item.name,
                implementation=item.implementation,
                state=item.state,
                reason=item.reason,
                evidence=item.evidence,
            )
            for item in report
        ],
    )


@router.get("/session", response_model=SessionResponse)
def session(request: Request, response: Response) -> SessionResponse:
    """Emite la sesión local y el token CSRF que la acompaña."""
    session_id, token = request.app.state.sessions.issue()
    response.set_cookie(
        key=SESSION_COOKIE,
        value=session_id,
        **session_cookie_flags(),
    )
    return SessionResponse(
        session_cookie=SESSION_COOKIE,
        csrf_token=token,
        csrf_header=CSRF_HEADER,
    )
