"""Seguridad de la superficie HTTP local.

La consola administra operaciones sensibles, así que la API no es un CRUD
convencional. Este módulo concentra las decisiones que hacen que la nueva
superficie no amplíe el modelo de amenaza:

* solo se atiende en loopback (la dirección la fija el arranque, no el cliente);
* ``Host`` debe ser un nombre local conocido: corta DNS rebinding, porque un
  dominio hostil que resuelva a 127.0.0.1 llega con su propio ``Host``;
* toda mutación exige ``Origin`` local y un token CSRF ligado a la sesión, de
  modo que ni un formulario cross-site ni una petición directa sin sesión pasan;
* la sesión es una cookie ``HttpOnly`` + ``SameSite=Strict`` emitida por
  ``GET /api/v1/session``; el token CSRF que viaja en la cabecera es su HMAC.

Loopback, CSRF y cookies **no** aíslan de un proceso local hostil: eso exige una
frontera de seguridad acreditada que este producto no tiene (ver la spec).
"""

from __future__ import annotations

import hmac
import ipaddress
import secrets
import threading
import time
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from hashlib import sha256
from urllib.parse import urlsplit

from aigate.api.errors import (
    CSRF_INVALID,
    HOST_NOT_ALLOWED,
    ORIGIN_NOT_ALLOWED,
    ApiError,
)

MUTATING_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
LOOPBACK_HOSTS = ("127.0.0.1", "localhost", "::1")
SESSION_COOKIE = "aigate_session"
CSRF_HEADER = "x-aigate-csrf"
MAX_SESSIONS = 64


def is_loopback(address: str) -> bool:
    """¿La dirección de escucha es exclusivamente local?"""
    try:
        return ipaddress.ip_address(address).is_loopback
    except ValueError:
        return False


def _hostname(value: str) -> str:
    """Nombre de host sin puerto, en minúsculas, sin corchetes de IPv6."""
    candidate = value.strip().lower()
    if candidate.startswith("["):
        end = candidate.find("]")
        return candidate[1:end] if end != -1 else candidate
    if candidate.count(":") == 1:
        return candidate.split(":", 1)[0]
    return candidate


@dataclass(frozen=True)
class ApiSettings:
    """Configuración de proceso del servidor. Inmutable y explícita."""

    address: str = "127.0.0.1"
    port: int = 8501
    api_version: str = "v1"
    version: str = "0.1.0"
    instance_id: str = field(default_factory=lambda: secrets.token_hex(6))
    started_at: float = field(default_factory=time.time)
    session_secret: bytes = field(default_factory=lambda: secrets.token_bytes(32))
    allowed_hosts: frozenset[str] = frozenset(LOOPBACK_HOSTS)

    @classmethod
    def local(cls, address: str = "127.0.0.1", port: int = 8501, **extra) -> ApiSettings:
        """Configuración para una dirección de escucha local concreta."""
        if not is_loopback(address):
            raise ValueError(f"la API solo escucha en loopback, no en {address!r}")
        hosts = set(LOOPBACK_HOSTS) | {address}
        return cls(address=address, port=port, allowed_hosts=frozenset(hosts), **extra)

    def allows_host(self, value: str | None) -> bool:
        return value is not None and _hostname(value) in self.allowed_hosts

    def allows_origin(self, value: str | None) -> bool:
        """``Origin`` debe ser local y con el mismo esquema que sirve la consola."""
        if not value:
            return False
        parts = urlsplit(value)
        if parts.scheme not in {"http", "https"}:
            return False
        return _hostname(parts.netloc) in self.allowed_hosts


class SessionRegistry:
    """Sesiones locales y su token CSRF derivado.

    Se guarda solo el identificador y su instante de emisión: el token CSRF es un
    HMAC del secreto de proceso, así que no hay estado secreto adicional que
    pueda filtrarse por disco.
    """

    def __init__(self, secret: bytes, *, max_sessions: int = MAX_SESSIONS) -> None:
        self._secret = secret
        self._max = max_sessions
        self._issued: dict[str, float] = {}
        self._lock = threading.Lock()

    def token_for(self, session_id: str) -> str:
        return hmac.new(self._secret, session_id.encode(), sha256).hexdigest()

    def issue(self) -> tuple[str, str]:
        session_id = secrets.token_urlsafe(24)
        with self._lock:
            self._issued[session_id] = time.monotonic()
            while len(self._issued) > self._max:
                oldest = min(self._issued, key=self._issued.__getitem__)
                self._issued.pop(oldest, None)
        return session_id, self.token_for(session_id)

    def verify(self, session_id: str | None, token: str | None) -> bool:
        if not session_id or not token:
            return False
        with self._lock:
            known = session_id in self._issued
        if not known:
            return False
        return hmac.compare_digest(self.token_for(session_id), token)


def check_request(
    settings: ApiSettings,
    sessions: SessionRegistry,
    *,
    method: str,
    headers: Mapping[str, str],
    cookies: Mapping[str, str],
) -> None:
    """Única puerta de admisión. Lanza ``ApiError`` si la petición no es admisible."""
    lowered = {key.lower(): value for key, value in headers.items()}
    if not settings.allows_host(lowered.get("host")):
        raise ApiError(
            HOST_NOT_ALLOWED,
            "El servidor solo atiende nombres locales. Abre la consola en 127.0.0.1 o localhost.",
            status=403,
        )
    if method.upper() not in MUTATING_METHODS:
        return
    if not settings.allows_origin(lowered.get("origin")):
        raise ApiError(
            ORIGIN_NOT_ALLOWED,
            "Origen no admitido: las operaciones solo se aceptan desde la propia consola.",
            status=403,
        )
    if not sessions.verify(cookies.get(SESSION_COOKIE), lowered.get(CSRF_HEADER)):
        raise ApiError(
            CSRF_INVALID,
            "Falta la sesión local o su token. Recarga la consola para renovarla.",
            status=403,
        )


def session_cookie_flags() -> dict[str, object]:
    """Atributos de la cookie de sesión: no legible por script, mismo sitio, local."""
    return {
        "httponly": True,
        "samesite": "strict",
        "secure": False,
        "path": "/",
    }


def allowed_hosts_documentation(settings: ApiSettings) -> Iterable[str]:
    """Nombres admitidos, en orden estable (para documentación y diagnósticos)."""
    return sorted(settings.allowed_hosts)
