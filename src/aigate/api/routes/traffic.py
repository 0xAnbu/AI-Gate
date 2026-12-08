"""Rutas de fuentes, tráfico y simulación.

El backend resuelve semántica de dominio (filtros, agregación, procedencia,
obsolescencia); la interfaz solo representa el resultado. Ningún parámetro del
navegador elige rutas del sistema: la fuente se identifica por el id que publica
`GET /sources` y el servidor la revalida contra sus directorios fijos.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request, UploadFile
from pydantic import BaseModel, ConfigDict, Field

from aigate.api.domain_errors import guard
from aigate.api.errors import VALIDATION_FAILED, ApiError
from aigate.application.services.simulation import simulate
from aigate.application.services.sources import (
    UPLOAD_MAX_BYTES,
    Source,
    available_sources,
    store_upload,
)
from aigate.application.services.traffic import (
    category_counts,
    evidence_classes,
    facet_options,
    filter_decisions,
    load_traffic,
    model_path,
    monitor,
    replay_frame,
)

router = APIRouter(tags=["traffic"])

#: Tope duro de lectura del cuerpo: se corta antes de cargar en memoria.
READ_CHUNK = 64 * 1024


class SourceOut(BaseModel):
    id: str
    kind: str
    label: str
    detail: str = ""

    @classmethod
    def of(cls, source: Source) -> SourceOut:
        return cls(id=source.id, kind=source.kind, label=source.label, detail=source.detail)


class MonitorIn(BaseModel):
    """Petición de monitorización: la fuente la nombra el id publicado por la API."""

    source_id: str = Field(min_length=3, max_length=200)
    ref: str = Field(default="head", max_length=32)
    manifest_agent: bool = True
    use_model: bool = True


class SimulationIn(BaseModel):
    """Simulación del borrador; la fuente es opcional porque el plan no la necesita."""

    source_id: str | None = Field(default=None, max_length=200)
    base: str = Field(default="head", max_length=32)
    manifest_agent: bool = True
    use_model: bool = True


class MonitorOut(BaseModel):
    """Resultado del motor con su identidad de cálculo (clave de caché y vigencia).

    Las decisiones son estructuras del motor: espejarlas campo a campo aquí sería una
    segunda definición del contrato de dominio, así que se publican tipadas como objetos
    con su identidad de cálculo explícita.
    """

    model_config = ConfigDict(extra="allow")

    key: dict[str, Any] = Field(default_factory=dict)
    decisions: list[dict[str, Any]] = Field(default_factory=list)
    counts: dict[str, int] = Field(default_factory=dict)
    facets: dict[str, list[str]] = Field(default_factory=dict)
    notes: list[str] = Field(default_factory=list)
    provenance: dict[str, Any] | None = None
    session: dict[str, str] | None = None


class SimulationOut(BaseModel):
    model_config = ConfigDict(extra="allow")

    key: dict[str, Any] = Field(default_factory=dict)
    at: str = ""
    impact: dict[str, Any] | None = None
    plan: dict[str, Any] | None = None
    validation: dict[str, Any] | None = None


def _console(request: Request):
    return request.app.state.console


@router.get("/sources", response_model=list[SourceOut])
def list_sources(request: Request) -> list[SourceOut]:
    console = _console(request)
    return [SourceOut.of(item) for item in guard(available_sources, console.cfg)]


@router.post("/sources/upload", response_model=SourceOut, status_code=201)
async def upload_source(request: Request, file: UploadFile) -> SourceOut:
    """Sube eventos E6. Límite y formato se comprueban en el servicio, no en el cliente."""
    console = _console(request)
    data = bytearray()
    while chunk := await file.read(READ_CHUNK):
        data.extend(chunk)
        if len(data) > UPLOAD_MAX_BYTES:
            raise ApiError(
                VALIDATION_FAILED,
                "El fichero supera el tamaño admitido.",
                status=413,
                details={"max_bytes": str(UPLOAD_MAX_BYTES)},
            )
    source = guard(store_upload, console.cfg, file.filename or "", bytes(data))
    return SourceOut.of(source)


@router.post("/traffic/monitor", response_model=MonitorOut)
def monitor_traffic(request: Request, body: MonitorIn) -> MonitorOut:
    """MONITOR sobre una fuente publicada. Sin efectos de red: solo evaluación."""
    console = _console(request)
    source = next(
        (item for item in guard(available_sources, console.cfg) if item.id == body.source_id),
        None,
    )
    if source is None:
        raise ApiError(
            "source_unavailable",
            "La fuente ya no está disponible. Recarga la lista.",
            status=404,
            details={"source_id": body.source_id},
        )
    loaded = guard(load_traffic, console.cfg, source, body.manifest_agent)
    model = model_path(console.cfg, body.use_model)
    result = guard(monitor, console.store, body.ref, loaded, model)
    decisions = list(result.get("decisions", ()))
    return MonitorOut(
        **{
            **result,
            "counts": category_counts(decisions),
            "facets": facet_options(decisions),
            "notes": list(loaded.notes),
            "provenance": loaded.provenance,
            "session": loaded.session,
        }
    )


@router.post("/simulation", response_model=SimulationOut)
def simulate_draft(request: Request, body: SimulationIn) -> SimulationOut:
    """SIMULATE del borrador: impacto, plan y validación. Nunca aplica nada."""
    console = _console(request)
    loaded = None
    if body.source_id:
        source = next(
            (item for item in guard(available_sources, console.cfg) if item.id == body.source_id),
            None,
        )
        if source is None:
            raise ApiError(
                "source_unavailable",
                "La fuente ya no está disponible. Recarga la lista.",
                status=404,
                details={"source_id": body.source_id},
            )
        loaded = guard(load_traffic, console.cfg, source, body.manifest_agent)
    model = model_path(console.cfg, body.use_model)
    result = guard(simulate, console.store, body.base, loaded, model)
    return SimulationOut(**result)


@router.get("/traffic/evidence")
def evidence_of_decision(request: Request, source_id: str, event_id: str) -> dict[str, Any]:
    """Evidencias de clasificación de un evento, resueltas en backend."""
    console = _console(request)
    source = next(
        (item for item in guard(available_sources, console.cfg) if item.id == source_id),
        None,
    )
    if source is None:
        raise ApiError("source_unavailable", "La fuente ya no está disponible.", status=404)
    loaded = guard(load_traffic, console.cfg, source, True)
    result = guard(monitor, console.store, "head", loaded, model_path(console.cfg, True))
    decision = next(
        (
            item
            for item in result.get("decisions", ())
            if str(item.get("event_id") or item.get("id")) == event_id
        ),
        None,
    )
    if decision is None:
        raise ApiError("not_found", "No existe ese evento en la fuente.", status=404)
    return {
        "event_id": event_id,
        "classes": evidence_classes(decision, loaded.session),
        "provenance": loaded.provenance,
    }


@router.get("/traffic/replay")
def replay(
    request: Request, source_id: str, offset: float = 0.0, speed: float = 1.0
) -> dict[str, Any]:
    """Posición y fotograma de reproducción: el backend decide qué es visible."""
    console = _console(request)
    source = next(
        (item for item in guard(available_sources, console.cfg) if item.id == source_id),
        None,
    )
    if source is None:
        raise ApiError("source_unavailable", "La fuente ya no está disponible.", status=404)
    loaded = guard(load_traffic, console.cfg, source, True)
    result = guard(monitor, console.store, "head", loaded, model_path(console.cfg, True))
    decisions = list(result.get("decisions", ()))
    position = max(0.0, min(1.0, offset * max(speed, 0.0)))
    return {
        "position": position,
        "frame": replay_frame(decisions, position),
        "visible": filter_decisions(decisions, {}),
    }
