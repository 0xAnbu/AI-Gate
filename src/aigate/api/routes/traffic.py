"""Rutas de fuentes, tráfico y simulación.

El backend resuelve semántica de dominio (filtros, agregación, procedencia,
obsolescencia); la interfaz solo representa el resultado. Ningún parámetro del
navegador elige rutas del sistema: la fuente se identifica por el id que publica
``GET /sources`` y el servidor la revalida contra sus directorios fijos.

Las lecturas derivadas de MONITOR (``/traffic/evidence``, ``/traffic/replay``)
**no** recalculan a ciegas con otros parámetros: reciben la misma selección del
operador —fuente, revisión, manifiesto, modelo— y la huella del cálculo previo. Si
la fuente o la revisión cambiaron, contestan ``stale`` para que la consola repita
MONITOR, en lugar de presentar como vigente un resultado de otros datos.
"""

from __future__ import annotations

import json
from collections import OrderedDict
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request, UploadFile
from pydantic import BaseModel, ConfigDict, Field

from aigate.api.domain_errors import SOURCE_UNAVAILABLE, guard, stale_result
from aigate.api.errors import NOT_FOUND, VALIDATION_FAILED, ApiError
from aigate.application.services.revisions import ref_identity
from aigate.application.services.simulation import simulate
from aigate.application.services.sources import (
    UPLOAD_MAX_BYTES,
    LoadedSource,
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
#: Resultados de MONITOR que se conservan por proceso (clave = selección + huella).
MONITOR_CACHE_ENTRIES = 8


class SourceOut(BaseModel):
    id: str
    kind: str
    label: str
    detail: str = ""

    @classmethod
    def of(cls, source: Source) -> SourceOut:
        return cls(id=source.id, kind=source.kind, label=source.label, detail=source.detail)


@dataclass(frozen=True)
class Selection:
    """Selección del operador y huella del cálculo que ya vio.

    La misma tupla sirve para MONITOR y para sus lecturas derivadas: si no coincide,
    el resultado anterior no describe lo que el servidor tiene ahora.
    """

    source_id: str
    ref: str = "head"
    manifest_agent: bool = True
    use_model: bool = False
    source_fingerprint: str | None = None
    ref_digest: str | None = None


class MonitorIn(BaseModel):
    """Petición de monitorización: la fuente la nombra el id publicado por la API."""

    source_id: str = Field(min_length=3, max_length=200)
    ref: str = Field(default="head", max_length=32)
    manifest_agent: bool = True
    use_model: bool = False


class SimulationIn(BaseModel):
    """Simulación del borrador; la fuente es opcional porque el plan no la necesita."""

    source_id: str | None = Field(default=None, max_length=200)
    base: str = Field(default="head", max_length=32)
    manifest_agent: bool = True
    use_model: bool = False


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


class EvidenceOut(BaseModel):
    """Evidencias de un evento, con la identidad del MONITOR que las produjo."""

    key: dict[str, Any] = Field(default_factory=dict)
    event_id: str
    classes: list[dict[str, str]] = Field(default_factory=list)
    provenance: dict[str, Any] | None = None


class ReplayOut(BaseModel):
    """Fotograma de reproducción y la identidad del MONITOR que lo produjo.

    ``position`` son segundos de la línea temporal histórica ya revelados; ``speed`` lo
    repite el servidor para que el cliente avance su reloj con el mismo factor.
    """

    key: dict[str, Any] = Field(default_factory=dict)
    position: float = 0.0
    speed: float = 1.0
    frame: dict[str, Any] = Field(default_factory=dict)
    visible: list[dict[str, Any]] = Field(default_factory=list)


class MonitorCache:
    """Últimos resultados de MONITOR, por identidad exacta de la selección.

    Evita recalcular en cada lectura derivada sin inventar vigencia: la clave incluye
    la huella de la fuente, la identidad resuelta de la revisión y los conmutadores
    que cambian el cálculo (manifiesto y modelo).
    """

    def __init__(self, max_entries: int = MONITOR_CACHE_ENTRIES) -> None:
        self._max = max_entries
        self._entries: OrderedDict[str, tuple[LoadedSource, dict[str, Any]]] = OrderedDict()

    def __len__(self) -> int:
        return len(self._entries)

    def get(self, key: str) -> tuple[LoadedSource, dict[str, Any]] | None:
        entry = self._entries.get(key)
        if entry is None:
            return None
        self._entries.move_to_end(key)
        return entry

    def put(self, key: str, entry: tuple[LoadedSource, dict[str, Any]]) -> None:
        self._entries[key] = entry
        self._entries.move_to_end(key)
        while len(self._entries) > self._max:
            self._entries.popitem(last=False)


def _console(request: Request):
    return request.app.state.console


def selection(
    source_id: str = Query(min_length=3, max_length=200, description="Id publicado por /sources."),
    ref: str = Query("head", max_length=32, description="Revisión evaluada por MONITOR."),
    manifest_agent: bool = Query(True, description="Nombra el perímetro registrado."),
    use_model: bool = Query(False, description="Score estadístico complementario."),
    source_fingerprint: str | None = Query(
        None, max_length=64, description="Huella de la fuente que el operador ya vio."
    ),
    ref_digest: str | None = Query(
        None, max_length=64, description="Digest de la revisión que el operador ya vio."
    ),
) -> Selection:
    """Selección del operador para las lecturas derivadas de MONITOR."""
    return Selection(
        source_id=source_id,
        ref=ref,
        manifest_agent=manifest_agent,
        use_model=use_model,
        source_fingerprint=source_fingerprint,
        ref_digest=ref_digest,
    )


def _source_of(console, source_id: str) -> Source:
    """Fuente publicada por el servidor; cualquier otro id es un 404 explícito."""
    source = next(
        (item for item in guard(available_sources, console.cfg) if item.id == source_id), None
    )
    if source is None:
        raise ApiError(
            SOURCE_UNAVAILABLE,
            "La fuente ya no está disponible. Recarga la lista.",
            status=404,
            details={"source_id": source_id},
        )
    return source


def _require_fresh(sel: Selection, loaded: LoadedSource, identity: dict[str, Any]) -> None:
    """La lectura derivada solo vale para los datos con los que se calculó MONITOR."""
    changed: dict[str, str] = {}
    if sel.source_fingerprint is not None and sel.source_fingerprint != loaded.fingerprint:
        changed["source"] = loaded.fingerprint
    current_digest = identity.get("digest")
    if sel.ref_digest is not None and sel.ref_digest != current_digest:
        changed["ref"] = str(current_digest)
    if changed:
        raise stale_result(
            f"El cálculo previo no corresponde a la selección actual: {', '.join(sorted(changed))} "
            f"cambió desde que se ejecutó MONITOR. Vuelve a ejecutar MONITOR y repite la lectura.",
            details=changed,
        )


def _monitor_of(request: Request, sel: Selection) -> tuple[LoadedSource, dict[str, Any]]:
    """MONITOR para la selección del operador, con caché por identidad y control de vigencia."""
    console = _console(request)
    source = _source_of(console, sel.source_id)
    loaded = guard(load_traffic, console.cfg, source, sel.manifest_agent)
    identity = guard(ref_identity, console.store, sel.ref)
    _require_fresh(sel, loaded, identity)
    cache: MonitorCache = request.app.state.monitors
    key = json.dumps(
        [sel.source_id, loaded.fingerprint, identity, sel.manifest_agent, sel.use_model],
        sort_keys=True,
    )
    cached = cache.get(key)
    if cached is not None:
        return cached
    result = guard(
        monitor,
        console.store,
        sel.ref,
        loaded,
        model_path(console.cfg, sel.use_model),
        informative_model=console.cfg.model_dir,
    )
    entry = (loaded, result)
    cache.put(key, entry)
    return entry


@router.get("/sources", response_model=list[SourceOut])
def list_sources(request: Request) -> list[SourceOut]:
    console = _console(request)
    return [SourceOut.of(item) for item in guard(available_sources, console.cfg)]


@router.post("/sources/upload", response_model=SourceOut, status_code=201)
async def upload_source(request: Request, file: UploadFile) -> SourceOut:
    """Sube eventos. Límite y formato se comprueban en el servicio, no en el cliente."""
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
    loaded, result = _monitor_of(
        request,
        Selection(
            source_id=body.source_id,
            ref=body.ref,
            manifest_agent=body.manifest_agent,
            use_model=body.use_model,
        ),
    )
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
        source = _source_of(console, body.source_id)
        loaded = guard(load_traffic, console.cfg, source, body.manifest_agent)
    model = model_path(console.cfg, body.use_model)
    result = guard(
        simulate,
        console.store,
        body.base,
        loaded,
        model,
        informative_model=console.cfg.model_dir,
    )
    return SimulationOut(**result)


@router.get("/traffic/evidence", response_model=EvidenceOut)
def evidence_of_decision(
    request: Request,
    sel: Annotated[Selection, Depends(selection)],
    event_id: str = Query(min_length=1, max_length=200),
) -> EvidenceOut:
    """Evidencias de clasificación de un evento, resueltas en backend."""
    loaded, result = _monitor_of(request, sel)
    decision = next(
        (
            item
            for item in result.get("decisions", ())
            if str(item.get("event_id") or item.get("id")) == event_id
        ),
        None,
    )
    if decision is None:
        raise ApiError(
            NOT_FOUND,
            "No existe ese evento en la fuente seleccionada.",
            status=404,
            details={"event_id": event_id},
        )
    return EvidenceOut(
        key=result.get("key", {}),
        event_id=event_id,
        classes=evidence_classes(decision, loaded.session),
        provenance=loaded.provenance,
    )


@router.get("/traffic/replay", response_model=ReplayOut)
def replay(
    request: Request,
    sel: Annotated[Selection, Depends(selection)],
    offset: float = Query(0.0, ge=0, description="Segundos ya reproducidos."),
    speed: float = Query(1.0, ge=0, description="Factor de avance que usa el cliente."),
) -> ReplayOut:
    """Fotograma de reproducción: el backend decide qué es visible en cada instante."""
    _, result = _monitor_of(request, sel)
    decisions = list(result.get("decisions", ()))
    return ReplayOut(
        key=result.get("key", {}),
        position=offset,
        speed=speed,
        frame=replay_frame(decisions, offset),
        visible=filter_decisions(decisions, {}),
    )
