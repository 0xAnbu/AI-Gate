"""Motor de tutoriales interactivos de la consola (E10).

Diseño en dos capas, para que añadir un tutorial no obligue a tocar el motor:

* :mod:`aigate.dashboard.tour_content` — **datos**: inventario de funcionalidades, registro de
  selectores estables (`data-tour-id` → selectores), selectores de clic seguro y la lista
  declarativa de tours y pasos. Es lo único que cambia al añadir, editar o borrar un tutorial.
* este módulo — **motor**: valida esos datos, los serializa y los entrega al runtime de cliente
  (`tour_runtime.js`), que dibuja overlay, spotlight y tarjetas dentro del documento de la
  consola y guarda el progreso en `localStorage`.

Por qué un runtime de cliente y no widgets de Streamlit: posicionar el resaltado y la tarjeta
exige medir el DOM (rectángulos, scroll, colisiones) y responder al teclado sin un rerun por
paso. El iframe same-origin de ``st.components.v1.html`` permite escribir en el documento de la
consola sin añadir dependencias ni cambiar el framework.

Contrato de un paso (todo declarativo; ver ``tour_content.TOURS``):

``id`` (estable), ``title``, ``body`` (HTML mínimo), ``note``, ``section``, ``view``,
``tab``, ``target`` (clave del registro), ``position``, ``interactive``, ``await``,
``prepare``/``cleanup`` (selectores de :data:`tour_content.SAFE_CLICKS`), ``fallback``
(``center`` o ``skip``) y ``covers`` (ids de :data:`tour_content.INVENTORY`).

Ningún paso puede pulsar controles que no estén en la lista segura: la validación lo impide
antes de publicar la configuración en el navegador.
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any, Final

import streamlit as st

from . import tour_content as content

RUNTIME: Final = Path(__file__).with_name("tour_runtime.js")
#: Tope de pasos por tutorial: evita el monolito que el propio encargo prohíbe.
MAX_STEPS: Final = 18
LEVELS: Final = (1, 2, 3)
POSITIONS: Final = ("auto", "right", "left", "top", "bottom", "center")
FALLBACKS: Final = ("center", "skip")


class TourConfigError(ValueError):
    """La configuración publicada no es coherente; se detecta antes de llegar al navegador."""


def tours() -> list[dict[str, Any]]:
    return content.TOURS


def targets() -> dict[str, list[str]]:
    return content.TARGETS


def inventory() -> list[dict[str, str]]:
    return content.INVENTORY


def problems() -> list[str]:
    """Incoherencias de la configuración (ids repetidos, selectores no seguros, cobertura)."""
    found: list[str] = []
    seen_tours: set[str] = set()
    seen_steps: set[str] = set()
    covered: dict[str, int] = {item["id"]: 0 for item in content.INVENTORY}
    views = set(content.VIEWS)
    for tour in content.TOURS:
        tour_id = tour.get("id", "")
        if not tour_id or tour_id in seen_tours:
            found.append(f"tour id repetido o vacío: {tour_id!r}")
        seen_tours.add(tour_id)
        if tour.get("level") not in LEVELS:
            found.append(f"{tour_id}: level debe ser 1, 2 o 3")
        if tour.get("level") == 2 and tour.get("view") not in views:
            found.append(f"{tour_id}: un tutorial de sección debe declarar una vista válida")
        for field in ("title", "summary"):
            if not tour.get(field):
                found.append(f"{tour_id}: falta {field}")
        steps = tour.get("steps") or []
        if not steps:
            found.append(f"{tour_id}: sin pasos")
        if len(steps) > MAX_STEPS:
            found.append(f"{tour_id}: {len(steps)} pasos supera el máximo {MAX_STEPS}")
        for step in steps:
            step_id = step.get("id", "")
            if not step_id or step_id in seen_steps:
                found.append(f"{tour_id}: paso repetido o sin id: {step_id!r}")
            seen_steps.add(step_id)
            for field in ("title", "body"):
                if not step.get(field):
                    found.append(f"{step_id}: falta {field}")
            view = step.get("view")
            if view is not None and view not in views:
                found.append(f"{step_id}: vista desconocida {view!r}")
            if step.get("tab") is not None and not isinstance(step.get("tab"), int):
                found.append(f"{step_id}: tab debe ser un índice entero")
            position = step.get("position", "auto")
            if position not in POSITIONS:
                found.append(f"{step_id}: posición desconocida {position!r}")
            if step.get("fallback") is not None and step["fallback"] not in FALLBACKS:
                found.append(f"{step_id}: fallback desconocido {step['fallback']!r}")
            target = step.get("target")
            if target is not None and target not in content.TARGETS:
                found.append(f"{step_id}: target sin registro de selectores {target!r}")
            for selector in (step.get("prepare") or []) + (step.get("cleanup") or []):
                if selector not in content.SAFE_CLICKS:
                    found.append(f"{step_id}: clic no declarado seguro: {selector!r}")
            if step.get("await") and not step.get("target"):
                found.append(f"{step_id}: un paso de espera necesita target para el contexto")
            for item in step.get("covers") or []:
                if item not in covered:
                    found.append(f"{step_id}: cobertura de funcionalidad desconocida {item!r}")
                else:
                    covered[item] += 1
    for key, selectors in content.TARGETS.items():
        if not selectors or not all(isinstance(sel, str) and sel for sel in selectors):
            found.append(f"{key}: registro de selectores vacío o inválido")
    for item, times in covered.items():
        if times == 0:
            found.append(f"funcionalidad sin cubrir: {item}")
    return found


def config() -> dict[str, Any]:
    """Configuración publicada al navegador; falla si la validación encuentra problemas."""
    found = problems()
    if found:
        raise TourConfigError("; ".join(found))
    return {
        "version": content.VERSION,
        "storageKey": content.STORAGE_KEY,
        "views": content.VIEWS,
        "defaultView": content.DEFAULT_VIEW,
        "introTour": content.INTRO_TOUR,
        "targets": content.TARGETS,
        "safeClicks": content.SAFE_CLICKS,
        "tours": content.TOURS,
    }


@lru_cache(maxsize=4)
def _runtime_source() -> str:
    return RUNTIME.read_text(encoding="utf-8")


def build_html(payload: dict[str, Any] | None = None) -> str:
    """Documento del iframe: configuración + runtime. ``</`` se escapa para no cerrar el script."""
    data = json.dumps(payload or config(), ensure_ascii=False, sort_keys=False).replace(
        "</", "<\\/"
    )
    # Un único <script>: el saneado de `st.html` conserva el bloque completo y garantiza que la
    # configuración exista antes de que el runtime se evalúe (con dos bloques se descartaba el
    # primero y el runtime se quedaba sin configuración).
    return f"<script>window.__aigateTourConfig = {data};\n{_runtime_source()}</script>"


def render() -> None:
    """Publica el motor una vez por ejecución (sidebar y vistas comparten instancia).

    Se monta en un ``st.iframe`` minúsculo y fuera del flujo visual: en Streamlit 1.67 el iframe
    de HTML propio es *same-origin* y con ``allow-scripts``, así que el runtime puede escribir en
    el documento de la consola y resaltar los elementos reales. Se descartó
    ``st.html(unsafe_allow_javascript=True)`` porque su saneado descarta el bloque cuando el
    cuerpo es grande (comprobado: el ``<script>`` no llega al DOM), y ``components.v1.html``
    porque está deprecado en 1.67.
    """
    try:
        html = build_html()
    except TourConfigError as error:  # pragma: no cover - la suite lo detecta antes
        st.caption(f"Tutoriales desactivados: {error}")
        return
    with st.container(key="tour-host"):
        st.iframe(html, height=1, tab_index=-1)
