"""Fuentes de tráfico que el servidor declara y sus límites.

La consola nunca globba ``data/processed`` ni acepta una ruta del navegador: enumera fixtures,
subidas y sesiones del inventario, y vuelve a validar cada clave contra esos directorios fijos
antes de abrir nada (:meth:`Source` + :func:`available_sources`).
"""

from __future__ import annotations

import hashlib
import os
import re
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final

from aigate.features.dataset import DatasetError, load_inventory
from aigate.policy.events import Event, EvidenceError, load_events

from ..config import ConsoleConfig, ConsoleError

UPLOAD_MAX_BYTES: Final = 5 * 1024 * 1024
UPLOAD_SUFFIXES: Final = (".json", ".jsonl", ".yaml", ".yml")
_FIXTURE_RE: Final = re.compile(r"^events-[a-z0-9-]+\.json$")
_UPLOAD_RE: Final = re.compile(r"^[0-9a-f]{16}\.(json|jsonl|yaml|yml)$")
_SESSION_RE: Final = re.compile(r"^[0-9]{8}T[0-9]{6}Z-[a-z0-9-]+$")


@dataclass(frozen=True)
class Source:
    kind: str  # fixture | upload | replay
    key: str
    label: str
    detail: str = ""

    @property
    def id(self) -> str:
        return f"{self.kind}:{self.key}"


@dataclass
class LoadedSource:
    source: Source
    events: list[Event]
    loaded_at: str
    fingerprint: str
    notes: list[str] = field(default_factory=list)
    session: dict[str, str] | None = None
    #: ``provenance`` declarada por el fichero de eventos (``LAB_DEMO``, ``FIXTURE``…), si la hay.
    provenance: dict[str, Any] | None = None

    @property
    def interval(self) -> tuple[float, float] | None:
        stamps = [e.ts for e in self.events if e.ts is not None]
        return (min(stamps), max(stamps)) if stamps else None


def inventory_rows(cfg: ConsoleConfig) -> list[dict[str, str]]:
    """Sesiones del inventario (D-029: único punto de entrada; nunca se globea processed/)."""
    if not cfg.inventory.is_file():
        return []
    try:
        return load_inventory(cfg.inventory)
    except DatasetError:
        return []


def available_sources(cfg: ConsoleConfig) -> list[Source]:
    sources = [
        Source("fixture", p.name, f"Fixture sintético · {p.name}", "FIXTURE público, no captura")
        for p in sorted(cfg.fixtures_dir.glob("events-*.json"))
        if _FIXTURE_RE.match(p.name)
    ]
    if cfg.uploads_dir.is_dir():
        sources += [
            Source("upload", p.name, f"Fichero cargado · {p.name}", "eventos E6 subidos")
            for p in sorted(cfg.uploads_dir.iterdir())
            if _UPLOAD_RE.match(p.name)
        ]
    sources += [
        Source(
            "replay",
            row["session_id"],
            f"Replay · {row['session_id']}",
            f"sesión histórica privada · {row['label']} · {row['provider']} · {row['route']}",
        )
        for row in inventory_rows(cfg)
        if _SESSION_RE.match(row["session_id"])
    ]
    return sources


def store_upload(cfg: ConsoleConfig, filename: str, data: bytes) -> Source:
    """Validate an uploaded E6 events file and keep it in the controlled uploads directory.

    Solo JSON/JSONL/YAML de eventos (nunca artefactos Joblib ni código); tamaño máximo
    :data:`UPLOAD_MAX_BYTES`; nombre por contenido, no el del navegador.
    """
    suffix = Path(filename).suffix.lower()
    if suffix not in UPLOAD_SUFFIXES:
        raise ConsoleError(f"formato no admitido {suffix or '(sin extensión)'}: {UPLOAD_SUFFIXES}")
    if len(data) > UPLOAD_MAX_BYTES:
        raise ConsoleError(f"el fichero supera {UPLOAD_MAX_BYTES // (1024 * 1024)} MiB")
    cfg.uploads_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    name = f"{hashlib.sha256(data).hexdigest()[:16]}{suffix}"
    fd, tmp = tempfile.mkstemp(prefix=".upload.", suffix=suffix, dir=cfg.uploads_dir)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
        try:
            events = load_events(tmp)
        except (EvidenceError, ValueError, UnicodeDecodeError) as error:
            raise ConsoleError(f"contenido no válido como eventos E6: {error}") from error
        if not events:
            raise ConsoleError("el fichero no contiene eventos")
        os.replace(tmp, cfg.uploads_dir / name)
    finally:
        Path(tmp).unlink(missing_ok=True)
    return Source("upload", name, f"Fichero cargado · {name}", "eventos E6 subidos")
