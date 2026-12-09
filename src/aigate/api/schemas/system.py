"""Contrato de sistema: salud, capacidades y sesión local."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

CapabilityState = Literal[
    "implemented",
    "available",
    "unavailable",
    "unsupported",
    "unvalidated",
]


class FrontendState(BaseModel):
    """Coherencia del frontend compilado que sirve este proceso."""

    state: Literal["ok", "missing", "incompatible"]
    built_at: str = ""
    api_version: str = ""
    message: str = ""


class HealthResponse(BaseModel):
    """Identidad de la instancia que responde. La usa la consola y los lanzadores."""

    status: Literal["ok"] = "ok"
    service: Literal["aigate"] = "aigate"
    instance_id: str = Field(description="Identidad de esta instancia del servidor.")
    version: str = Field(description="Versión del paquete AIGate.")
    api_version: str = Field(description="Versión del contrato HTTP, sin prefijo.")
    started_at: str = Field(description="Instante de arranque, ISO 8601 UTC.")
    uptime_seconds: float = Field(ge=0, description="Segundos desde el arranque.")
    frontend: FrontendState | None = Field(
        default=None, description="Estado del artefacto compilado servido en este origen."
    )


class CapabilityItem(BaseModel):
    """Responsabilidad dependiente del sistema, con su estado normalizado."""

    name: str
    implementation: str
    state: CapabilityState
    reason: str = ""
    evidence: dict[str, str] = Field(default_factory=dict)


class CapabilitiesResponse(BaseModel):
    """Foto de lo que esta máquina puede hacer ahora mismo."""

    platform: str
    transport: str
    capabilities: list[CapabilityItem]


class SessionResponse(BaseModel):
    """Token CSRF de la sesión recién emitida, para cabeceras de mutación."""

    session_cookie: str
    csrf_token: str
    csrf_header: str


class ApiErrorPayload(BaseModel):
    code: str = Field(description="Código estable que el cliente puede traducir.")
    message: str = Field(description="Mensaje accionable para el operador.")
    fields: dict[str, str] = Field(default_factory=dict)
    details: dict[str, str] = Field(default_factory=dict)


class ApiErrorBody(BaseModel):
    error: ApiErrorPayload
