"""Esquemas Pydantic del contrato HTTP. La verdad está aquí, no en TypeScript."""

from .system import (
    ApiErrorBody,
    ApiErrorPayload,
    CapabilitiesResponse,
    CapabilityItem,
    HealthResponse,
    SessionResponse,
)

__all__ = [
    "ApiErrorBody",
    "ApiErrorPayload",
    "CapabilitiesResponse",
    "CapabilityItem",
    "HealthResponse",
    "SessionResponse",
]
