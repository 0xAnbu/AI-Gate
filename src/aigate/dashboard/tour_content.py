"""Contenido declarativo de los tutoriales de la consola (E10).

Este módulo es **solo datos**: el inventario de funcionalidades, el registro de selectores
estables, la lista de clics permitidos y los tours con sus pasos. Añadir un tutorial nuevo aquí
no obliga a tocar el motor (:mod:`aigate.dashboard.tour`) ni el runtime del navegador.

Cómo añadir un paso
-------------------
1. Elige el elemento real y comprueba su ``key=`` en la vista (Streamlit lo expone como clase
   CSS ``st-key-<key>``). Añade una entrada en :data:`TARGETS` si el elemento no está ya.
2. Añade el paso a un tour con un ``id`` único, ``title``, ``body`` y ``covers`` con los ids de
   :data:`INVENTORY` que explica.
3. Si el paso necesita abrir un desplegable o un diálogo, usa ``prepare``/``cleanup`` con un
   selector de :data:`SAFE_CLICKS` (y añádelo allí si es nuevo: nada de acciones destructivas).
4. Ejecuta ``pytest tests/unit/test_dashboard_tour.py``: la validación falla si un elemento del
   inventario queda sin cubrir, si un selector no es seguro o si un id se repite.

Nada de este archivo ejecuta código de la aplicación: solo describe dónde mirar y qué contar.
"""

from __future__ import annotations

from typing import Any, Final

#: Versión del contrato config↔runtime y del formato guardado en localStorage.
VERSION: Final = 1
STORAGE_KEY: Final = "aigate.tours.v1"
INTRO_TOUR: Final = "intro"
DEFAULT_VIEW: Final = "trafico"

#: Rutas reales de `st.navigation` (app.py). El runtime navega pulsando el enlace del sidebar.
VIEWS: Final[dict[str, str]] = {"trafico": "/trafico", "reglas": "/reglas"}

#: Inventario de funcionalidades accesibles. La matriz de cobertura se genera de aquí
#: (`scripts/tour_matrix.py`) y la suite exige que **todo** id esté referenciado por algún paso.
INVENTORY: Final[list[dict[str, str]]] = [
    # --- marco y navegación -----------------------------------------------------------------
    {"id": "brand", "section": "Marco", "control": "Marca de la consola", "element": "brand"},
    {"id": "nav-trafico", "section": "Marco", "control": "Enlace a Tráfico", "element": "nav-*"},
    {"id": "nav-reglas", "section": "Marco", "control": "Enlace a Reglas", "element": "nav-*"},
    {
        "id": "sidebar-lab",
        "section": "Marco",
        "control": "Nodo de estado del helper",
        "element": "sidebar-bottom",
    },
    # --- Tráfico ----------------------------------------------------------------------------
    {
        "id": "t-topbar",
        "section": "Tráfico",
        "control": "Barra superior y chips",
        "element": "topbar",
    },
    {
        "id": "t-hero",
        "section": "Tráfico",
        "control": "Cabecera de la vista",
        "element": "hero-traffic",
    },
    {"id": "t-reload", "section": "Tráfico", "control": "Recargar fuente", "element": "reload"},
    {"id": "t-source", "section": "Tráfico", "control": "Fuente de tráfico", "element": "src_id"},
    {
        "id": "t-manifest-agent",
        "section": "Tráfico",
        "control": "Nombrar perímetro como lab-agent",
        "element": "manifest_agent",
    },
    {
        "id": "t-model",
        "section": "Tráfico",
        "control": "Evidencia ML del modelo E5",
        "element": "use_model",
    },
    {
        "id": "t-monitor-ref",
        "section": "Tráfico",
        "control": "Revisión evaluada (MONITOR)",
        "element": "monitor_ref",
    },
    {"id": "t-upload", "section": "Tráfico", "control": "Cargar eventos E6", "element": "upload"},
    {"id": "t-filters", "section": "Tráfico", "control": "Filtros por dimensión", "element": "f_*"},
    {
        "id": "t-time",
        "section": "Tráfico",
        "control": "Filtro de intervalo temporal",
        "element": "f_time_*",
    },
    {
        "id": "t-table",
        "section": "Tráfico",
        "control": "Tabla de eventos y decisiones",
        "element": "panel-traffic",
    },
    {
        "id": "t-pager",
        "section": "Tráfico",
        "control": "Paginación de la tabla",
        "element": "t_page",
    },
    {
        "id": "t-inspect",
        "section": "Tráfico",
        "control": "Inspeccionar evento",
        "element": "detail_event",
    },
    {
        "id": "t-detail",
        "section": "Tráfico",
        "control": "Detalle explicable del evento",
        "element": "panel-events-detail",
    },
    {"id": "t-trace", "section": "Tráfico", "control": "Traza de evaluación", "element": "trace"},
    {
        "id": "t-summary",
        "section": "Tráfico",
        "control": "Resumen de decisiones",
        "element": "panel-policy-summary",
    },
    {
        "id": "t-metrics",
        "section": "Tráfico",
        "control": "Tarjetas de totales",
        "element": "metrics",
    },
    {
        "id": "t-replay",
        "section": "Tráfico",
        "control": "Replay histórico",
        "element": "panel-events-replay",
    },
    {
        "id": "t-replay-speed",
        "section": "Tráfico",
        "control": "Velocidad del replay",
        "element": "rp_speed_label",
    },
    {
        "id": "t-replay-start",
        "section": "Tráfico",
        "control": "Iniciar replay",
        "element": "rp_start",
    },
    {
        "id": "t-replay-pause",
        "section": "Tráfico",
        "control": "Pausar replay",
        "element": "rp_pause",
    },
    {
        "id": "t-replay-reset",
        "section": "Tráfico",
        "control": "Reiniciar replay",
        "element": "rp_reset",
    },
    {
        "id": "t-context",
        "section": "Tráfico",
        "control": "Contexto de ejecución (cgroups v2)",
        "element": "exec-context",
    },
    # --- Reglas · borrador ------------------------------------------------------------------
    {
        "id": "r-topbar",
        "section": "Reglas",
        "control": "Barra superior con versiones",
        "element": "topbar",
    },
    {
        "id": "r-metrics",
        "section": "Reglas",
        "control": "Tarjetas de borrador y revisión",
        "element": "metrics",
    },
    {"id": "r-new-rule", "section": "Reglas", "control": "Nueva regla", "element": "new_rule"},
    {"id": "r-save-rev", "section": "Reglas", "control": "Guardar revisión", "element": "save_rev"},
    {"id": "r-tabs", "section": "Reglas", "control": "Pestañas de Reglas", "element": "tabs"},
    {
        "id": "r-query",
        "section": "Reglas · borrador",
        "control": "Buscador de reglas",
        "element": "r_query",
    },
    {
        "id": "r-kinds",
        "section": "Reglas · borrador",
        "control": "Filtro por tipo",
        "element": "r_kinds",
    },
    {
        "id": "r-selected",
        "section": "Reglas · borrador",
        "control": "Selección de regla",
        "element": "r_selected",
    },
    {
        "id": "r-edit",
        "section": "Reglas · borrador",
        "control": "Editar regla",
        "element": "r_edit",
    },
    {
        "id": "r-toggle",
        "section": "Reglas · borrador",
        "control": "Habilitar o deshabilitar regla",
        "element": "r_toggle",
    },
    {
        "id": "r-delete",
        "section": "Reglas · borrador",
        "control": "Eliminar regla",
        "element": "r_delete",
    },
    {
        "id": "r-panel-rules",
        "section": "Reglas · borrador",
        "control": "Listado de reglas del borrador",
        "element": "panel-rules",
    },
    {
        "id": "r-validation",
        "section": "Reglas · borrador",
        "control": "Validación y cambios pendientes",
        "element": "panel-policy-validation",
    },
    {
        "id": "r-revisions",
        "section": "Reglas · borrador",
        "control": "Estado de revisiones",
        "element": "panel-side-revisions",
    },
    {
        "id": "r-conflict",
        "section": "Reglas · borrador",
        "control": "Aviso y resolución de conflicto",
        "element": "panel-policy-conflict",
    },
    {
        "id": "e-kind",
        "section": "Editor de regla",
        "control": "Tipo de regla",
        "element": "ed_kind",
    },
    {
        "id": "e-id",
        "section": "Editor de regla",
        "control": "Identificador estable",
        "element": "ed_id",
    },
    {
        "id": "e-action",
        "section": "Editor de regla",
        "control": "Acción de la regla",
        "element": "ed_action",
    },
    {
        "id": "e-scope",
        "section": "Editor de regla",
        "control": "Ámbito de aplicación",
        "element": "ed_scope_mode",
    },
    {
        "id": "e-priority",
        "section": "Editor de regla",
        "control": "Prioridad",
        "element": "ed_priority",
    },
    {
        "id": "e-enabled",
        "section": "Editor de regla",
        "control": "Regla habilitada",
        "element": "ed_enabled",
    },
    {"id": "e-reason", "section": "Editor de regla", "control": "Motivo", "element": "ed_reason"},
    {
        "id": "e-dst",
        "section": "Editor de regla",
        "control": "Destino IP/CIDR y puertos",
        "element": "ed_dst_*",
    },
    {
        "id": "e-protocol",
        "section": "Editor de regla",
        "control": "Protocolo y dirección",
        "element": "ed_protocol",
    },
    {
        "id": "e-domain",
        "section": "Editor de regla",
        "control": "Dominio/SNI y categoría",
        "element": "ed_domain",
    },
    {
        "id": "e-ml",
        "section": "Editor de regla",
        "control": "Umbral ML de la regla",
        "element": "ed_ml",
    },
    {
        "id": "e-ack",
        "section": "Editor de regla",
        "control": "Confirmación de regla sin selectores",
        "element": "ed_ack_all",
    },
    {
        "id": "e-submit",
        "section": "Editor de regla",
        "control": "Añadir o guardar en el borrador",
        "element": "ed_submit",
    },
    {
        "id": "d-delete",
        "section": "Diálogos",
        "control": "Confirmar borrado de regla",
        "element": "del_confirm",
    },
    {
        "id": "d-save",
        "section": "Diálogos",
        "control": "Guardar revisión con mensaje",
        "element": "save_msg",
    },
    {
        "id": "d-restore",
        "section": "Diálogos",
        "control": "Restaurar revisión como nueva",
        "element": "rs_confirm",
    },
    # --- Reglas · simulación ----------------------------------------------------------------
    {
        "id": "s-panel",
        "section": "Reglas · simulación",
        "control": "Panel de simulación",
        "element": "panel-sim",
    },
    {
        "id": "s-source",
        "section": "Reglas · simulación",
        "control": "Fuente de datos de la simulación",
        "element": "src_id",
    },
    {
        "id": "s-base",
        "section": "Reglas · simulación",
        "control": "Revisión base",
        "element": "sim_base",
    },
    {
        "id": "s-run",
        "section": "Reglas · simulación",
        "control": "Simular borrador",
        "element": "sim_run",
    },
    {
        "id": "s-impact",
        "section": "Reglas · simulación",
        "control": "Impacto de la simulación",
        "element": "panel-sim-impact",
    },
    {
        "id": "s-plan",
        "section": "Reglas · simulación",
        "control": "Plan de enforcement",
        "element": "panel-side-plan",
    },
    {
        "id": "s-plan-table",
        "section": "Reglas · simulación",
        "control": "Tabla de traducibilidad",
        "element": "plan-table",
    },
    # --- Reglas · aplicación ----------------------------------------------------------------
    {
        "id": "a-status",
        "section": "Reglas · aplicación",
        "control": "Panel de estado del helper",
        "element": "panel-apply-status",
    },
    {
        "id": "a-status-btn",
        "section": "Reglas · aplicación",
        "control": "Consultar estado del helper",
        "element": "ap_status",
    },
    {
        "id": "a-resolve",
        "section": "Reglas · aplicación",
        "control": "Resolver operación pendiente",
        "element": "resolve_*",
    },
    {
        "id": "a-ops",
        "section": "Reglas · aplicación",
        "control": "Operaciones de red",
        "element": "panel-apply-ops",
    },
    {
        "id": "a-rev",
        "section": "Reglas · aplicación",
        "control": "Revisión a aplicar",
        "element": "ap_rev",
    },
    {
        "id": "a-preview",
        "section": "Reglas · aplicación",
        "control": "Previsualizar aplicación",
        "element": "ap_preview",
    },
    {
        "id": "a-confirm",
        "section": "Reglas · aplicación",
        "control": "Confirmar operación de red",
        "element": "net-confirm",
    },
    {
        "id": "a-ack",
        "section": "Reglas · aplicación",
        "control": "Aceptar retirada de reglas",
        "element": "ack_rm",
    },
    {
        "id": "a-rollback",
        "section": "Reglas · aplicación",
        "control": "Revertir aplicación",
        "element": "ap_rollback",
    },
    {
        "id": "a-cleanup",
        "section": "Reglas · aplicación",
        "control": "Retirar filtro AIGate",
        "element": "ap_cleanup",
    },
    {
        "id": "a-rebind",
        "section": "Reglas · aplicación",
        "control": "Vincular namespace recreado",
        "element": "ap_rebind",
    },
    {
        "id": "a-lastop",
        "section": "Reglas · aplicación",
        "control": "Última operación y su petición",
        "element": "last-op",
    },
    {
        "id": "a-verify",
        "section": "Reglas · aplicación",
        "control": "Verificación de conectividad",
        "element": "panel-side-verify",
    },
    {
        "id": "a-verify-btn",
        "section": "Reglas · aplicación",
        "control": "Verificar conectividad",
        "element": "vf_run",
    },
    {
        "id": "a-evidence",
        "section": "Reglas · aplicación",
        "control": "Evidencia completa de la verificación",
        "element": "evidence-json",
    },
    # --- Reglas · historial -----------------------------------------------------------------
    {
        "id": "h-panel",
        "section": "Reglas · historial",
        "control": "Historial de revisiones",
        "element": "panel-history",
    },
    {
        "id": "h-old",
        "section": "Reglas · historial",
        "control": "Comparar desde",
        "element": "d_old",
    },
    {
        "id": "h-new",
        "section": "Reglas · historial",
        "control": "Comparar hasta",
        "element": "d_new",
    },
    {
        "id": "h-restore-rev",
        "section": "Reglas · historial",
        "control": "Revisión a restaurar",
        "element": "rs_rev",
    },
    {
        "id": "h-restore-open",
        "section": "Reglas · historial",
        "control": "Restaurar como revisión nueva",
        "element": "rs_open",
    },
    {
        "id": "h-ops",
        "section": "Reglas · historial",
        "control": "Operaciones de red registradas",
        "element": "panel-history-ops",
    },
    {
        "id": "h-recoveries",
        "section": "Reglas · historial",
        "control": "Recuperaciones del helper",
        "element": "panel-side-recoveries",
    },
]

#: Registro ``data-tour-id`` → selectores CSS ordenados por preferencia. Solo se usan clases
#: ``st-key-*`` (que Streamlit genera desde ``key=``), ``data-testid`` estables de Streamlit y
#: el propio botón de ayuda; nunca rutas posicionales ni textos visibles.
TARGETS: Final[dict[str, list[str]]] = {
    "brand": ["[data-testid='stSidebarUserContent'] .brand"],
    "nav-trafico": [
        "[class*='st-key-nav-active-trafico'] a",
        "[class*='st-key-nav-idle-trafico'] a",
    ],
    "nav-reglas": [
        "[class*='st-key-nav-active-reglas'] a",
        "[class*='st-key-nav-idle-reglas'] a",
    ],
    "sidebar": ["[data-testid='stSidebar']"],
    "sidebar-lab": ["[class*='st-key-sidebar-bottom'] .node", "[class*='st-key-sidebar-bottom']"],
    "topbar": ["[data-testid='stMain'] .topbar"],
    "hero-trafico": ["[class*='st-key-hero-traffic']"],
    "reload": ["[class*='st-key-reload']"],
    "metrics-trafico": [
        "[class*='st-key-metrics-traffic'] .metrics",
        "[class*='st-key-metrics-traffic']",
    ],
    "panel-source": ["[class*='st-key-panel-side-source']"],
    "source-select": ["[class*='st-key-panel-side-source'] [class*='st-key-src_id']"],
    "manifest-agent": ["[class*='st-key-manifest_agent']"],
    "use-model": ["[class*='st-key-use_model']"],
    "monitor-ref": ["[class*='st-key-monitor_ref']"],
    "upload": ["[class*='st-key-upload']"],
    "filters": ["[class*='st-key-f_scope']"],
    "time-filter": ["[class*='st-key-f_time']"],
    "table": ["[class*='st-key-panel-traffic']"],
    "pager": ["[class*='st-key-t_page']"],
    "inspect": ["[class*='st-key-detail_event']"],
    "detail": ["[class*='st-key-panel-events-detail']"],
    "trace": ["[class*='st-key-trace']"],
    "summary": ["[class*='st-key-panel-policy-summary']"],
    "replay": ["[class*='st-key-panel-events-replay']"],
    "replay-speed": ["[class*='st-key-rp_speed_label']"],
    "replay-start": ["[class*='st-key-rp_start']"],
    "replay-pause": ["[class*='st-key-rp_pause']"],
    "replay-reset": ["[class*='st-key-rp_reset']"],
    "context": ["[class*='st-key-exec-context']"],
    "help": ["#aigate-tour-root .tour-help"],
    "hero-reglas": ["[class*='st-key-hero-rules']"],
    "metrics-reglas": ["[data-testid='stMain'] .metrics"],
    "new-rule": ["[class*='st-key-new_rule']"],
    "save-rev": ["[class*='st-key-save_rev']"],
    "tabs": ["[data-testid='stTabs']"],
    "rules-panel": ["[class*='st-key-panel-rules']"],
    "rules-query": ["[class*='st-key-r_query']"],
    "rules-kinds": ["[class*='st-key-r_kinds']"],
    "rules-selected": ["[class*='st-key-r_selected']"],
    "rule-edit": ["[class*='st-key-r_edit']"],
    "rule-toggle": ["[class*='st-key-r_toggle']"],
    "rule-delete": ["[class*='st-key-r_delete']"],
    "revisions": ["[class*='st-key-panel-side-revisions']"],
    "validation": ["[class*='st-key-panel-policy-validation']"],
    "conflict": ["[class*='st-key-panel-policy-conflict']"],
    "dialog": ["[data-testid='stDialog']"],
    "ed-kind": ["[class*='st-key-ed_kind']"],
    "ed-id": ["[class*='st-key-ed_id']"],
    "ed-action": ["[class*='st-key-ed_action']", "[class*='st-key-ed_fixed']"],
    "ed-scope": ["[class*='st-key-ed_scope_mode']"],
    "ed-priority": ["[class*='st-key-ed_priority']"],
    "ed-enabled": ["[class*='st-key-ed_enabled']"],
    "ed-reason": ["[class*='st-key-ed_reason']"],
    "ed-dst": ["[class*='st-key-ed_dst_net']", "[class*='st-key-ed_dst_port']"],
    "ed-protocol": ["[class*='st-key-ed_protocol']", "[class*='st-key-ed_direction']"],
    "ed-domain": ["[class*='st-key-ed_domain']", "[class*='st-key-ed_category']"],
    "ed-ml": ["[class*='st-key-ed_ml']"],
    "ed-ack": ["[class*='st-key-ed_ack_all']"],
    "ed-submit": ["[data-testid='stDialog'] [class*='st-key-ed_submit']"],
    "del-confirm": ["[class*='st-key-del_confirm']"],
    "save-msg": ["[class*='st-key-save_msg']"],
    "save-confirm": ["[class*='st-key-save_confirm']"],
    "rs-confirm": ["[class*='st-key-rs_confirm']"],
    "sim-panel": ["[class*='st-key-panel-sim']"],
    "sim-source": ["[class*='st-key-panel-sim'] [class*='st-key-src_id']"],
    "sim-base": ["[class*='st-key-sim_base']"],
    "sim-run": ["[class*='st-key-sim_run']"],
    "sim-impact": ["[class*='st-key-panel-sim-impact']"],
    "sim-plan": ["[class*='st-key-panel-side-plan']"],
    "plan-table": ["[class*='st-key-plan-table']"],
    "apply-status": ["[class*='st-key-panel-apply-status']"],
    "ap-status": ["[class*='st-key-ap_status']"],
    "apply-ops": ["[class*='st-key-panel-apply-ops']"],
    "ap-rev": ["[class*='st-key-ap_rev']"],
    "ap-preview": ["[class*='st-key-ap_preview']"],
    "net-confirm": ["[class*='st-key-net-confirm']"],
    "ack-rm": ["[class*='st-key-ack_rm']"],
    "ap-rollback": ["[class*='st-key-ap_rollback']"],
    "ap-cleanup": ["[class*='st-key-ap_cleanup']"],
    "ap-rebind": ["[class*='st-key-ap_rebind']"],
    "resolve": ["[class*='st-key-net-resolve']"],
    "last-op": ["[class*='st-key-last-op']"],
    "verify": ["[class*='st-key-panel-side-verify']"],
    "verify-run": ["[class*='st-key-vf_run']"],
    "evidence-json": ["[class*='st-key-evidence-json']"],
    "history": ["[class*='st-key-panel-history']"],
    "compare-old": ["[class*='st-key-d_old']"],
    "compare-new": ["[class*='st-key-d_new']"],
    "restore-rev": ["[class*='st-key-rs_rev']"],
    "restore-open": ["[class*='st-key-rs_open']"],
    "history-ops": ["[class*='st-key-panel-history-ops']"],
    "recoveries": ["[class*='st-key-panel-side-recoveries']"],
}

#: Selectores que el runtime puede pulsar por su cuenta: abrir/cerrar desplegables, cambiar de
#: pestaña, navegar entre vistas y abrir el editor de reglas (borrador, sin efecto de red).
#: Cualquier otro clic está prohibido: la validación de :mod:`aigate.dashboard.tour` lo impide.
SAFE_CLICKS: Final[tuple[str, ...]] = (
    "[data-testid='stExpander'] summary",
    "[data-testid='stTabs'] [role='tab']",
    "[class*='st-key-nav-idle-trafico'] a",
    "[class*='st-key-nav-idle-reglas'] a",
    "[class*='st-key-new_rule'] button",
    "[data-testid='stDialog'] button[aria-label='Close']",
)

ACCION_REAL = (
    "<p class='tour-note-inline'>Esta acción tiene efecto real en el laboratorio. El tutorial "
    "<strong>no la ejecuta</strong>: te explica qué ocurre para que decidas tú.</p>"
)


def _step(**data: Any) -> dict[str, Any]:
    """Paso con los campos opcionales a ``None`` (el runtime los ignora)."""
    base = {
        "id": "",
        "title": "",
        "body": "",
        "note": None,
        "section": None,
        "view": None,
        "tab": None,
        "target": None,
        "position": "auto",
        "interactive": False,
        "await": None,
        "prepare": None,
        "cleanup": None,
        "fallback": None,
        "covers": (),
    }
    data.setdefault("wait_for", None)
    base.update(data)
    # ``await`` es palabra reservada en Python: el campo del contrato se escribe ``wait_for``.
    base["await"] = base.pop("wait_for")
    base["covers"] = list(base["covers"])
    return base


#: Los tres niveles del encargo: 1 introducción, 2 tutoriales por sección, 3 flujos de trabajo.
TOURS: Final[list[dict[str, Any]]] = [
    # ----------------------------------------------------------------------------------- nivel 1
    {
        "id": INTRO_TOUR,
        "level": 1,
        "title": "Primeros pasos",
        "section": "Introducción",
        "summary": "Qué es AIGate, cómo se navega y dónde está la ayuda.",
        "view": None,
        "steps": [
            _step(
                id="intro-que-es",
                title="Bienvenido a la consola de AIGate",
                body=(
                    "<p>AIGate observa el tráfico de un agente de IA en un laboratorio local, "
                    "lo evalúa con un motor de reglas y aplica bloqueos con nftables <em>solo</em> "
                    "en un namespace aislado.</p><p>La consola tiene dos vistas: "
                    "<strong>Tráfico</strong> (qué se observó y por qué) y <strong>Reglas</strong> "
                    "(qué políticas existen y cómo se aplican).</p>"
                ),
                section="Introducción",
                position="center",
            ),
            _step(
                id="intro-sidebar",
                title="La barra lateral",
                body=(
                    "<p>Arriba está la marca y debajo la navegación. Al pie, el "
                    "<strong>estado del helper</strong>: si responde, si el namespace está "
                    "acreditado y qué revisión está aplicada.</p>"
                ),
                section="Introducción",
                target="sidebar",
                position="right",
                covers=("brand", "sidebar-lab"),
            ),
            _step(
                id="intro-nav",
                title="Dos vistas, dos preguntas",
                body=(
                    "<p><strong>Tráfico</strong> responde «¿qué se observó?». "
                    "<strong>Reglas</strong> responde «¿qué hago con eso?». Puedes cambiar de vista "
                    "en cualquier momento; el tutorial te acompañará.</p>"
                ),
                section="Introducción",
                target="nav-trafico",
                position="right",
                covers=("nav-trafico", "nav-reglas"),
            ),
            _step(
                id="intro-topbar",
                title="La barra superior te dice en qué modo estás",
                body=(
                    "<p>Cada chip es una garantía que puedes citar: modo (<code>MONITOR</code>), "
                    "procedencia de la fuente, estado del contexto de ejecución y que la consola "
                    "escucha solo en loopback.</p>"
                ),
                section="Introducción",
                view="trafico",
                target="topbar",
                position="bottom",
                covers=("t-topbar",),
            ),
            _step(
                id="intro-metrics",
                title="Tres cifras para orientarte",
                body=(
                    "<p>Flujos observados, <strong>decisiones</strong> de bloqueo y las que piden "
                    "atención. Una decisión BLOCK <em>no</em> es un bloqueo efectivo: eso se "
                    "comprueba con conexiones nuevas en Reglas.</p>"
                ),
                section="Introducción",
                view="trafico",
                target="metrics-trafico",
                position="bottom",
                covers=("t-metrics",),
            ),
            _step(
                id="intro-help",
                title="Ayuda siempre a mano",
                body=(
                    "<p>Este botón abre el <strong>centro de ayuda</strong>: todos los tutoriales, "
                    "su progreso y la opción de repetirlos o reiniciarlos. También puedes empezar "
                    "el tutorial de la sección en la que estés.</p>"
                ),
                section="Introducción",
                target="help",
                position="left",
            ),
            _step(
                id="intro-seguridad",
                title="Qué hace y qué no hace este tutorial",
                body=(
                    f"<p>El tutorial resalta y explica; nunca aplica reglas, no borra nada y no "
                    f"habla con el helper por su cuenta.{ACCION_REAL}</p>"
                    "<p>Puedes salir con <kbd>Esc</kbd> o con la ✕ en cualquier momento: nada "
                    "queda a medias.</p>"
                ),
                section="Introducción",
                position="center",
                fallback="center",
            ),
            _step(
                id="intro-fin",
                title="Listo: sigue por donde quieras",
                body=(
                    "<p>Cuando entres en una sección te ofreceré su tutorial. Para tareas completas, "
                    "abre <strong>Flujos de trabajo</strong> en el centro de ayuda.</p>"
                ),
                section="Introducción",
                position="center",
                fallback="center",
            ),
        ],
    },
    # ----------------------------------------------------------------------------------- nivel 2
    {
        "id": "seccion-trafico",
        "level": 2,
        "title": "Vista Tráfico",
        "section": "Tráfico",
        "summary": "Fuentes, filtros, tabla de eventos, detalle explicable, replay y contexto.",
        "view": "trafico",
        "steps": [
            _step(
                id="t-hero",
                title="Observación del perímetro",
                body=(
                    "<p>Esta cabecera resume la idea de la vista: cada fila es un flujo "
                    "<em>completado</em> evaluado por el motor de reglas sobre una revisión guardada."
                    "</p><p><strong>Recargar fuente</strong> vuelve a leer el fichero o la sesión "
                    "elegida; no cambia nada de red.</p>"
                ),
                section="Tráfico · cabecera",
                view="trafico",
                target="hero-trafico",
                position="bottom",
                covers=("t-hero", "t-reload"),
            ),
            _step(
                id="t-source",
                title="De dónde salen los datos",
                body=(
                    "<p>El desplegable lista solo fuentes que el servidor ha decidido exponer: "
                    "fixtures públicos, ficheros que cargues aquí y sesiones del inventario privado."
                    "</p><p>El navegador no puede inventar una ruta: si no está en la lista, no se "
                    "puede cargar.</p>"
                ),
                section="Tráfico · fuente",
                view="trafico",
                target="source-select",
                position="left",
                covers=("t-source",),
            ),
            _step(
                id="t-manifest",
                title="Nombrar el perímetro registrado",
                body=(
                    "<p>Con sesiones grabadas, este interruptor decide si el ámbito se muestra con "
                    "el nombre del agente registrado en el manifiesto (<code>lab-agent</code>) o con "
                    "el del namespace real. Solo aparece con fuentes de tipo replay.</p>"
                ),
                section="Tráfico · fuente",
                view="trafico",
                target="manifest-agent",
                position="left",
                covers=("t-manifest-agent",),
                fallback="skip",
            ),
            _step(
                id="t-model",
                title="Evidencia estadística (opcional)",
                body=(
                    "<p>Añade el score del modelo de E5 a cada flujo. Es <strong>evidencia "
                    "complementaria</strong>: no identifica al proceso y nunca bloquea por sí "
                    "sola.</p><p>Si no hay modelo instalado, el interruptor queda deshabilitado y "
                    "MONITOR sigue funcionando igual.</p>"
                ),
                section="Tráfico · fuente",
                view="trafico",
                target="use-model",
                position="left",
                covers=("t-model",),
            ),
            _step(
                id="t-monitor-ref",
                title="Con qué reglas se evalúa",
                body=(
                    "<p>Elige la revisión guardada que se usa para decidir. <strong>HEAD</strong> es "
                    "la última guardada; el borrador no se evalúa aquí, se prueba en Simulación.</p>"
                ),
                section="Tráfico · fuente",
                view="trafico",
                target="monitor-ref",
                position="left",
                covers=("t-monitor-ref",),
            ),
            _step(
                id="t-upload",
                title="Cargar tus propios eventos",
                body=(
                    "<p>Acepta JSON, JSONL o YAML de eventos del contrato E6, hasta 5 MiB. El "
                    "fichero se valida antes de aceptarlo y se guarda con un nombre derivado de su "
                    "contenido.</p><p>No se ejecuta: solo se lee como datos.</p>"
                ),
                section="Tráfico · fuente",
                view="trafico",
                target="upload",
                position="left",
                covers=("t-upload",),
            ),
            _step(
                id="t-filters",
                title="Filtros: seis dimensiones",
                body=(
                    "<p>Cada filtro se combina con <strong>Y</strong> entre dimensiones y con "
                    "<strong>O</strong> dentro de la misma. Un valor ausente aparece como «sin "
                    "evidencia» o «sin dato» en lugar de desaparecer.</p>"
                ),
                section="Tráfico · tabla",
                view="trafico",
                target="filters",
                position="bottom",
                covers=("t-filters",),
                fallback="skip",
            ),
            _step(
                id="t-time",
                title="Filtrar por momento",
                body=(
                    "<p>Este control recorta por segundos desde el primer flujo. Los eventos sin "
                    "timestamp no se inventan: quedan fuera del intervalo.</p>"
                ),
                section="Tráfico · tabla",
                view="trafico",
                target="time-filter",
                position="bottom",
                covers=("t-time",),
                fallback="skip",
            ),
            _step(
                id="t-table",
                title="La tabla de eventos",
                body=(
                    "<p>Cada fila es una decisión con su regla ganadora y su ámbito. Las columnas "
                    "separan lo <em>observado</em> de lo <em>decidido</em> para que puedas auditar "
                    "el porqué sin creerte solo el resultado.</p>"
                ),
                section="Tráfico · tabla",
                view="trafico",
                target="table",
                position="top",
                covers=("t-table",),
            ),
            _step(
                id="t-pager",
                title="Páginas y selección",
                body=(
                    "<p>La tabla muestra 25 filas por página. <strong>Inspeccionar evento</strong> "
                    "abre el detalle del flujo elegido; los filtros se conservan.</p>"
                ),
                section="Tráfico · tabla",
                view="trafico",
                target="pager",
                position="top",
                covers=("t-pager", "t-inspect"),
                fallback="skip",
            ),
            _step(
                id="t-detail",
                title="Por qué se decidió así",
                body=(
                    "<p>El detalle reúne la evidencia determinista (destino, SNI/Host, categoría, "
                    "ámbito y su procedencia), la evidencia ML, la regla ganadora, las reglas "
                    "desplazadas por precedencia y lo que <em>no</em> se pudo traducir a nftables."
                    "</p>"
                ),
                section="Tráfico · detalle",
                view="trafico",
                target="detail",
                position="left",
                covers=("t-detail",),
                fallback="skip",
            ),
            _step(
                id="t-trace",
                title="La traza, paso a paso",
                body=(
                    "<p>Dentro del detalle, este desplegable muestra la evaluación regla por regla "
                    "hasta la ganadora. Es la forma más rápida de responder «¿por qué esta fila y "
                    "no otra?».</p>"
                ),
                section="Tráfico · detalle",
                view="trafico",
                target="trace",
                position="left",
                prepare=["[data-testid='stExpander'] summary"],
                covers=("t-trace",),
                fallback="skip",
            ),
            _step(
                id="t-summary",
                title="Recuento por decisión",
                body=(
                    "<p>Distribución de ALLOW, ALERT, REVIEW y BLOCK, categorías observadas y "
                    "estado del modelo. Sirve para detectar de un vistazo si una regla nueva "
                    "cambia demasiado.</p>"
                ),
                section="Tráfico · resumen",
                view="trafico",
                target="summary",
                position="left",
                covers=("t-summary",),
            ),
            _step(
                id="t-replay",
                title="Replay: revivir la captura",
                body=(
                    "<p>Reproduce los flujos en su orden e intervalos reales, a la velocidad que "
                    "elijas. Alimenta MONITOR, nunca APPLY: no instala ni cambia ninguna regla.</p>"
                ),
                section="Tráfico · replay",
                view="trafico",
                target="replay",
                position="top",
                covers=(
                    "t-replay",
                    "t-replay-speed",
                    "t-replay-start",
                    "t-replay-pause",
                    "t-replay-reset",
                ),
                fallback="skip",
            ),
            _step(
                id="t-context",
                title="Contexto de ejecución",
                body=(
                    "<p>Identidad del grupo de procesos con cgroups v2: ejecución, agente, cgroup, "
                    "namespace, proceso principal y hora de la comprobación.</p><p>Acredita "
                    "<em>quién</em> ejecuta, no qué conexión abrió: eso exigiría eBPF.</p>"
                ),
                section="Tráfico · contexto",
                view="trafico",
                target="context",
                position="top",
                prepare=["[data-testid='stExpander'] summary"],
                covers=("t-context",),
            ),
            _step(
                id="t-cierre",
                title="Cuando lo tengas claro, pasa a Reglas",
                body=(
                    "<p>Tráfico te dice qué pasó. El siguiente paso natural es decidir: abre "
                    "<strong>Reglas</strong> y te explico el borrador, la simulación y la aplicación."
                    "</p>"
                ),
                section="Tráfico · cierre",
                view="trafico",
                position="center",
                fallback="center",
            ),
        ],
    },
    {
        "id": "seccion-reglas-borrador",
        "level": 2,
        "title": "Reglas · borrador",
        "section": "Reglas",
        "summary": "Crear, editar, habilitar y validar reglas, y guardar revisiones.",
        "view": "reglas",
        "steps": [
            _step(
                id="r-topbar",
                title="Tres números que mandan",
                body=(
                    "<p>Versión del <strong>borrador</strong>, revisión <strong>HEAD</strong> "
                    "guardada y revisión <strong>EFECTIVA</strong> en el namespace. Si HEAD y "
                    "efectiva no coinciden, hay cambios guardados sin aplicar.</p>"
                ),
                section="Reglas · cabecera",
                view="reglas",
                target="topbar",
                position="bottom",
                covers=("r-topbar",),
            ),
            _step(
                id="r-metrics",
                title="Qué hay y qué está pendiente",
                body=(
                    "<p>Reglas en el borrador, última revisión guardada y revisión efectiva. Es el "
                    "resumen que necesitas antes de tocar nada.</p>"
                ),
                section="Reglas · cabecera",
                view="reglas",
                target="metrics-reglas",
                position="bottom",
                covers=("r-metrics",),
            ),
            _step(
                id="r-header-actions",
                title="Crear y guardar",
                body=(
                    "<p><strong>Nueva regla</strong> abre el editor. <strong>Guardar revisión</strong> "
                    "congela el borrador como una revisión numerada e inmutable; se habilita cuando "
                    "hay cambios pendientes.</p>"
                ),
                section="Reglas · cabecera",
                view="reglas",
                target="new-rule",
                position="bottom",
                covers=("r-new-rule", "r-save-rev"),
            ),
            _step(
                id="r-tabs",
                title="Cuatro pestañas, cuatro preguntas",
                body=(
                    "<p><strong>Borrador y reglas</strong> (qué tengo), <strong>Simulación</strong> "
                    "(qué cambiaría), <strong>Aplicación</strong> (qué está instalado y cómo se "
                    "aplica) e <strong>Historial</strong> (qué pasó).</p>"
                ),
                section="Reglas · pestañas",
                view="reglas",
                target="tabs",
                position="bottom",
                covers=("r-tabs",),
            ),
            _step(
                id="r-query",
                title="Encontrar una regla",
                body=(
                    "<p>Busca por identificador, destino, puerto o motivo y filtra por tipo "
                    "(whitelist, blacklist, determinista, ML). Es un filtro de vista: no toca el "
                    "borrador.</p>"
                ),
                section="Reglas · borrador",
                view="reglas",
                target="rules-query",
                position="bottom",
                covers=("r-query", "r-kinds"),
            ),
            _step(
                id="r-selected",
                title="Elegir la regla de trabajo",
                body=(
                    "<p>La regla seleccionada es la que alimenta los botones de al lado. Cambiar de "
                    "selección no modifica nada.</p>"
                ),
                section="Reglas · borrador",
                view="reglas",
                target="rules-selected",
                position="left",
                covers=("r-selected",),
                fallback="skip",
            ),
            _step(
                id="r-edit",
                title="Editar",
                body=(
                    "<p>Abre el formulario completo de la regla. Los cambios van al borrador: "
                    "hasta que guardes una revisión, nada es definitivo.</p>"
                ),
                section="Reglas · borrador",
                view="reglas",
                target="rule-edit",
                position="left",
                covers=("r-edit",),
                fallback="skip",
            ),
            _step(
                id="r-toggle-delete",
                title="Habilitar y eliminar",
                body=(
                    "<p><strong>Habilitar/Deshabilitar</strong> conserva la regla pero la saca de la "
                    "evaluación.</p><p><strong>Eliminar</strong> abre una confirmación y la quita del "
                    "borrador; la revisión guardada no cambia.</p>"
                ),
                section="Reglas · borrador",
                view="reglas",
                target="rule-toggle",
                position="left",
                covers=("r-toggle", "r-delete", "d-delete"),
                fallback="skip",
            ),
            _step(
                id="r-panel-rules",
                title="El listado",
                body=(
                    "<p>Cada tarjeta resume una regla: tipo, acción, ámbito, prioridad y motivo. El "
                    "motivo es obligatorio porque aparece en cada decisión que explique.</p>"
                ),
                section="Reglas · borrador",
                view="reglas",
                target="rules-panel",
                position="top",
                covers=("r-panel-rules",),
            ),
            _step(
                id="r-validation",
                title="Validación y cambios pendientes",
                body=(
                    "<p>Errores y avisos del borrador, más el diff frente a la revisión guardada. "
                    "Si algo impide guardar, se explica aquí y junto al campo.</p>"
                ),
                section="Reglas · borrador",
                view="reglas",
                target="validation",
                position="left",
                covers=("r-validation",),
            ),
            _step(
                id="r-revisions",
                title="Estado de las revisiones",
                body=(
                    "<p>HEAD, versión del borrador, cambios pendientes, si la simulación está "
                    "obsoleta, la correlación con el helper y la coherencia del kernel.</p>"
                ),
                section="Reglas · borrador",
                view="reglas",
                target="revisions",
                position="left",
                covers=("r-revisions",),
            ),
            _step(
                id="r-conflict",
                title="Si dos pestañas editan a la vez",
                body=(
                    "<p>Cuando otra sesión guardó antes, aparece este aviso: puedes aplicar tu cambio "
                    "sobre la versión nueva o descartarlo. Nunca se pierde trabajo en silencio.</p>"
                ),
                section="Reglas · borrador",
                view="reglas",
                target="conflict",
                position="left",
                covers=("r-conflict",),
                fallback="skip",
            ),
            _step(
                id="e-open",
                title="El editor, por dentro",
                body=(
                    "<p>Abro el editor para que lo veas. Estos campos definen <em>qué</em> cubre la "
                    "regla y <em>qué</em> hace; nada de lo que hagamos aquí se aplica al firewall.</p>"
                ),
                section="Editor de regla",
                view="reglas",
                target="dialog",
                position="left",
                prepare=["[class*='st-key-new_rule'] button"],
                cleanup=["[data-testid='stDialog'] button[aria-label='Close']"],
                covers=("e-kind", "e-id", "e-action"),
                fallback="skip",
            ),
            _step(
                id="e-scope",
                title="Ámbito, prioridad y motivo",
                body=(
                    "<p>El <strong>ámbito</strong> decide a quién se aplica (el agente acreditado, "
                    "cualquiera o un nombre concreto). La <strong>prioridad</strong> ordena dentro "
                    "del mismo nivel. El <strong>motivo</strong> viaja con cada decisión.</p>"
                ),
                section="Editor de regla",
                view="reglas",
                target="ed-scope",
                position="left",
                covers=("e-scope", "e-priority", "e-enabled", "e-reason"),
            ),
            _step(
                id="e-selectors",
                title="Selectores: cuanto más precisos, mejor",
                body=(
                    "<p>Destino IP/CIDR y puertos, protocolo, dirección, dominio o SNI, categoría y "
                    "—si es una regla ML— el umbral de score.</p><p>Si dejas los selectores vacíos, "
                    "la regla cubre <strong>todo su ámbito</strong>: por eso el editor te lo pide "
                    "confirmar.</p>"
                ),
                section="Editor de regla",
                view="reglas",
                target="ed-dst",
                position="left",
                covers=("e-dst", "e-protocol", "e-domain", "e-ml", "e-ack"),
            ),
            _step(
                id="e-submit",
                title="Añadir al borrador",
                body=(
                    "<p>Este botón escribe en el borrador y vuelve a la lista. Lo cierro sin guardar: "
                    "el borrador queda como estaba y la revisión guardada ni se toca.</p>"
                ),
                section="Editor de regla",
                view="reglas",
                target="ed-submit",
                position="left",
                cleanup=["[data-testid='stDialog'] button[aria-label='Close']"],
                covers=("e-submit", "d-save"),
            ),
        ],
    },
    {
        "id": "seccion-reglas-simulacion",
        "level": 2,
        "title": "Reglas · simulación",
        "section": "Simulación",
        "summary": "Probar el borrador sobre datos reales y ver el plan antes de aplicar.",
        "view": "reglas",
        "steps": [
            _step(
                id="s-panel",
                title="Simular no aplica nada",
                body=(
                    "<p>Aquí pruebas el <strong>borrador</strong> contra una revisión base y una "
                    "fuente de datos. El resultado es una comparación: no se instala ninguna regla."
                    "</p>"
                ),
                section="Simulación",
                view="reglas",
                tab=1,
                target="sim-panel",
                position="bottom",
                covers=("s-panel",),
            ),
            _step(
                id="s-inputs",
                title="Fuente y base",
                body=(
                    "<p>La fuente elige qué tráfico se evalúa; la base, con qué reglas se compara el "
                    "borrador. Cambiar cualquiera de las dos invalida un resultado anterior y la "
                    "consola lo marca como obsoleto.</p>"
                ),
                section="Simulación",
                view="reglas",
                tab=1,
                target="sim-source",
                position="bottom",
                covers=("s-source", "s-base"),
                fallback="skip",
            ),
            _step(
                id="s-run",
                title="Ejecutar la simulación",
                body=(
                    "<p>Calcula el impacto, el plan de enforcement y la validación del borrador en "
                    "una sola pasada.</p>"
                ),
                section="Simulación",
                view="reglas",
                tab=1,
                target="sim-run",
                position="bottom",
                covers=("s-run",),
            ),
            _step(
                id="s-impact",
                title="Qué cambiaría",
                body=(
                    "<p>Cuántas decisiones cambian, con ejemplos, y qué excepciones se respetan. Si "
                    "una regla candidata se vuelve más amplia de lo que parece, se ve aquí antes de "
                    "aplicar.</p>"
                ),
                section="Simulación",
                view="reglas",
                tab=1,
                target="sim-impact",
                position="left",
                covers=("s-impact",),
                fallback="skip",
            ),
            _step(
                id="s-plan",
                title="El plan que llegaría a nftables",
                body=(
                    "<p>Solo se incluye lo que el adaptador puede aplicar <em>fielmente</em>. Lo que "
                    "no se puede traducir aparece como excluido con su motivo: una regla por dominio "
                    "sobre una IP compartida, por ejemplo.</p>"
                ),
                section="Simulación",
                view="reglas",
                tab=1,
                target="sim-plan",
                position="left",
                covers=("s-plan",),
                fallback="skip",
            ),
            _step(
                id="s-plan-table",
                title="La tabla de traducibilidad",
                body=(
                    "<p>Cada selector, su decisión, el mecanismo que la haría cumplir y su "
                    "limitación. Es el documento que justifica qué se aplica y qué solo se "
                    "monitoriza.</p>"
                ),
                section="Simulación",
                view="reglas",
                tab=1,
                target="plan-table",
                position="top",
                prepare=["[data-testid='stExpander'] summary"],
                covers=("s-plan-table",),
                fallback="skip",
            ),
        ],
    },
    {
        "id": "seccion-reglas-aplicacion",
        "level": 2,
        "title": "Reglas · aplicación",
        "section": "Aplicación",
        "summary": "Estado del helper, aplicar con confirmación, verificar, revertir y limpiar.",
        "view": "reglas",
        "steps": [
            _step(
                id="a-status",
                title="El estado manda",
                body=(
                    "<p>Antes de aplicar necesitas saber si el helper responde, si el namespace está "
                    "acreditado y si la revisión efectiva cuadra con el almacén. Las comprobaciones "
                    "verdes son la condición para habilitar el resto.</p>"
                ),
                section="Aplicación · estado",
                view="reglas",
                tab=2,
                target="apply-status",
                position="bottom",
                covers=("a-status",),
            ),
            _step(
                id="a-status-btn",
                title="Consultar el estado",
                body=(
                    "<p>Único botón que habla con el helper sin cambiar nada: es una lectura. Si el "
                    "laboratorio cambió por fuera, aquí te enteras.</p>"
                ),
                section="Aplicación · estado",
                view="reglas",
                tab=2,
                target="ap-status",
                position="bottom",
                covers=("a-status-btn",),
            ),
            _step(
                id="a-resolve",
                title="Operaciones pendientes",
                body=(
                    "<p>Si un envío quedó sin respuesta, la operación se persiste y se muestra aquí. "
                    "«Resolver» reenvía <em>la misma</em> petición, no una nueva, para no repetir un "
                    "cambio de red.</p>"
                ),
                section="Aplicación · operaciones",
                view="reglas",
                tab=2,
                target="resolve",
                position="bottom",
                covers=("a-resolve",),
                fallback="skip",
            ),
            _step(
                id="a-ops",
                title="Del borrador al namespace",
                body=(
                    "<p>Este bloque es el recorrido completo: elegir revisión, previsualizar, "
                    "confirmar, y después revertir o retirar el filtro. Cada acción pide su propia "
                    "confirmación.</p>"
                ),
                section="Aplicación · operaciones",
                view="reglas",
                tab=2,
                target="apply-ops",
                position="top",
                covers=("a-ops", "a-rev"),
                fallback="skip",
            ),
            _step(
                id="a-preview",
                title="Previsualizar",
                body=(
                    "<p>Calcula qué se instalaría y qué se retiraría, con el token del estado que "
                    "estás viendo. Si el estado efectivo cambia mientras decides, la confirmación se "
                    "invalida en lugar de aplicarse sobre otra cosa.</p>"
                ),
                section="Aplicación · operaciones",
                view="reglas",
                tab=2,
                target="ap-preview",
                position="left",
                covers=("a-preview",),
                fallback="skip",
            ),
            _step(
                id="a-confirm",
                title="Confirmar es el paso con efecto real",
                body=(
                    f"<p>La confirmación ejecuta el cambio en el namespace autorizado. Nada se aplica "
                    f"con un clic accidental: hay que previsualizar primero.{ACCION_REAL}</p>"
                ),
                section="Aplicación · operaciones",
                view="reglas",
                tab=2,
                target="net-confirm",
                position="left",
                covers=("a-confirm",),
                fallback="skip",
            ),
            _step(
                id="a-ack",
                title="Retirar todas las reglas",
                body=(
                    "<p>Si una revisión deja el plan vacío, la consola te pide confirmar que entiendes "
                    "que se retiran todas las reglas instaladas. Sin esa marca, el botón no se "
                    "habilita.</p>"
                ),
                section="Aplicación · operaciones",
                view="reglas",
                tab=2,
                target="ack-rm",
                position="left",
                covers=("a-ack",),
                fallback="skip",
            ),
            _step(
                id="a-rollback",
                title="Revertir",
                body=(
                    "<p>Vuelve a la revisión efectiva anterior usando el historial del propio helper. "
                    "Es la salida de emergencia cuando algo no se comporta como esperabas.</p>"
                ),
                section="Aplicación · operaciones",
                view="reglas",
                tab=2,
                target="ap-rollback",
                position="left",
                covers=("a-rollback",),
                fallback="skip",
            ),
            _step(
                id="a-cleanup",
                title="Retirar el filtro de AIGate",
                body=(
                    "<p>Borra solo la tabla propia de AIGate en el namespace. No toca el firewall del "
                    "host ni tablas ajenas.</p>"
                ),
                section="Aplicación · operaciones",
                view="reglas",
                tab=2,
                target="ap-cleanup",
                position="left",
                covers=("a-cleanup",),
                fallback="skip",
            ),
            _step(
                id="a-rebind",
                title="Namespace recreado",
                body=(
                    "<p>Si el laboratorio se recreó, el estado queda desligado y aparece este botón "
                    "para volver a vincularlo. Solo se muestra cuando la recuperación lo pide.</p>"
                ),
                section="Aplicación · operaciones",
                view="reglas",
                tab=2,
                target="ap-rebind",
                position="left",
                covers=("a-rebind",),
                fallback="skip",
            ),
            _step(
                id="a-verify",
                title="Verificar con conexiones nuevas",
                body=(
                    "<p>Ejecuta sondas fijas del laboratorio: la excepción debe seguir accesible, el "
                    "destino bloqueado debe fallar y un proceso externo debe seguir llegando. Sin "
                    "esto no hay «bloqueo verificado», solo una decisión.</p>"
                ),
                section="Aplicación · verificación",
                view="reglas",
                tab=2,
                target="verify",
                position="left",
                covers=("a-verify", "a-verify-btn"),
                fallback="skip",
            ),
            _step(
                id="a-evidence",
                title="La evidencia, en crudo",
                body=(
                    "<p>Cada verificación guarda su JSON y marca si sigue siendo vigente. Si el "
                    "estado cambió, la etiqueta pasa a «histórica»: no se presenta como actual.</p>"
                ),
                section="Aplicación · verificación",
                view="reglas",
                tab=2,
                target="evidence-json",
                position="left",
                prepare=["[data-testid='stExpander'] summary"],
                covers=("a-evidence",),
                fallback="skip",
            ),
            _step(
                id="a-lastop",
                title="La última operación, exacta",
                body=(
                    "<p>Petición y respuesta tal como viajaron al helper. Es lo que necesitas para "
                    "explicar un resultado raro sin adivinar.</p>"
                ),
                section="Aplicación · verificación",
                view="reglas",
                tab=2,
                target="last-op",
                position="left",
                prepare=["[data-testid='stExpander'] summary"],
                covers=("a-lastop",),
                fallback="skip",
            ),
        ],
    },
    {
        "id": "seccion-reglas-historial",
        "level": 2,
        "title": "Reglas · historial",
        "section": "Historial",
        "summary": "Comparar revisiones, restaurar una anterior y revisar qué pasó.",
        "view": "reglas",
        "steps": [
            _step(
                id="h-panel",
                title="Todo lo que se guardó",
                body=(
                    "<p>Lista de revisiones con su mensaje, fecha y digest. Nada se borra: una "
                    "revisión es inmutable y siempre se puede consultar.</p>"
                ),
                section="Historial",
                view="reglas",
                tab=3,
                target="history",
                position="bottom",
                covers=("h-panel",),
            ),
            _step(
                id="h-compare",
                title="Comparar dos revisiones",
                body=(
                    "<p>Elige el rango y la consola muestra el diff de reglas entre ambas. Sirve para "
                    "responder «¿qué cambió exactamente entre la que funcionaba y esta?».</p>"
                ),
                section="Historial",
                view="reglas",
                tab=3,
                target="compare-old",
                position="bottom",
                covers=("h-old", "h-new"),
                fallback="skip",
            ),
            _step(
                id="h-restore",
                title="Restaurar sin reescribir pasado",
                body=(
                    "<p>Restaurar no modifica la revisión antigua: crea una <strong>nueva</strong> "
                    "revisión con las reglas de aquella. El historial sigue contando la verdad.</p>"
                ),
                section="Historial",
                view="reglas",
                tab=3,
                target="restore-rev",
                position="bottom",
                covers=("h-restore-rev", "h-restore-open", "d-restore"),
                fallback="skip",
            ),
            _step(
                id="h-ops",
                title="Operaciones de red",
                body=(
                    "<p>Qué se aplicó, cuándo, con qué resultado y qué revisiones siguieron. Se "
                    "correlaciona con las decisiones y con el estado del helper.</p>"
                ),
                section="Historial",
                view="reglas",
                tab=3,
                target="history-ops",
                position="top",
                covers=("h-ops",),
                fallback="skip",
            ),
            _step(
                id="h-recoveries",
                title="Recuperaciones",
                body=(
                    "<p>Cuando el helper detecta un estado que no puede resolver solo (namespace "
                    "cambiado, tabla ajena, operación huérfana), lo deja escrito aquí con la acción "
                    "sugerida.</p>"
                ),
                section="Historial",
                view="reglas",
                tab=3,
                target="recoveries",
                position="left",
                covers=("h-recoveries",),
                fallback="skip",
            ),
        ],
    },
    # ----------------------------------------------------------------------------------- nivel 3
    {
        "id": "flujo-investigar-trafico",
        "level": 3,
        "title": "Flujo: investigar qué pasó",
        "section": "Flujo · investigación",
        "summary": "De la fuente al detalle explicable de un evento concreto.",
        "view": None,
        "steps": [
            _step(
                id="fi-fuente",
                title="1 · Elige la fuente",
                body=(
                    "<p>Empieza en <strong>Tráfico</strong>. Selecciona la captura o sesión que "
                    "quieres investigar y comprueba el intervalo y la huella que muestra el panel."
                    "</p>"
                ),
                section="Flujo · investigación",
                view="trafico",
                target="source-select",
                position="left",
                covers=(),
            ),
            _step(
                id="fi-filtra",
                title="2 · Acota el ruido",
                body=(
                    "<p>Filtra por decisión, categoría o ámbito hasta quedarte con las filas que te "
                    "interesan. Los filtros se combinan entre sí y no alteran los datos.</p>"
                ),
                section="Flujo · investigación",
                view="trafico",
                target="filters",
                position="bottom",
                fallback="skip",
            ),
            _step(
                id="fi-inspecciona",
                title="3 · Abre un evento",
                body=(
                    "<p>Elige una fila en <strong>Inspeccionar evento</strong>. El detalle aparece "
                    "debajo de la tabla con toda la evidencia disponible.</p>"
                ),
                section="Flujo · investigación",
                view="trafico",
                target="inspect",
                position="top",
                fallback="skip",
            ),
            _step(
                id="fi-razona",
                title="4 · Lee la decisión, no solo el resultado",
                body=(
                    "<p>Comprueba la regla ganadora, las reglas desplazadas por precedencia y las "
                    "condiciones sin traducción. Si falta evidencia y la decisión era relevante, la "
                    "acción correcta es REVIEW, no bloquear.</p>"
                ),
                section="Flujo · investigación",
                view="trafico",
                target="detail",
                position="left",
                fallback="skip",
            ),
            _step(
                id="fi-replay",
                title="5 · Reconstruye el orden",
                body=(
                    "<p>El replay reproduce la secuencia temporal. Es la forma de ver si el "
                    "comportamiento fue puntual o sostenido.</p>"
                ),
                section="Flujo · investigación",
                view="trafico",
                target="replay",
                position="top",
                fallback="skip",
            ),
            _step(
                id="fi-siguiente",
                title="6 · Decide el siguiente paso",
                body=(
                    "<p>Si concluyes que hace falta una regla, ve a <strong>Reglas → Borrador</strong>. "
                    "Si el problema es una regla existente, empieza por <strong>Simulación</strong> para "
                    "ver qué cambiaría.</p>"
                ),
                section="Flujo · investigación",
                view="trafico",
                position="center",
                fallback="center",
            ),
        ],
    },
    {
        "id": "flujo-crear-regla",
        "level": 3,
        "title": "Flujo: crear una regla y guardarla",
        "section": "Flujo · reglas",
        "summary": "Del editor a una revisión guardada, sin aplicar nada todavía.",
        "view": None,
        "steps": [
            _step(
                id="fc-abrir",
                title="1 · Abre Reglas",
                body=(
                    "<p>Todo empieza en el <strong>borrador</strong>: un área de trabajo que no "
                    "afecta al firewall hasta que se guarda y se aplica.</p>"
                ),
                section="Flujo · reglas",
                view="reglas",
                tab=0,
                target="new-rule",
                position="bottom",
            ),
            _step(
                id="fc-nueva",
                title="2 · Pulsa «Nueva regla»",
                body=(
                    "<p>Abre el editor. Puedes hacerlo tú ahora: el tutorial esperará y seguirá "
                    "cuando el formulario aparezca.</p>"
                ),
                section="Flujo · reglas",
                view="reglas",
                tab=0,
                target="new-rule",
                position="bottom",
                wait_for="[class*='st-key-ed_kind']",
            ),
            _step(
                id="fc-tipo",
                title="3 · Tipo y ámbito",
                body=(
                    "<p>Elige el tipo según la precedencia (whitelist, blacklist, determinista, ML) y "
                    "el ámbito al que se aplica. Para «solo mi agente local», el ámbito es el agente "
                    "acreditado.</p>"
                ),
                section="Flujo · reglas",
                view="reglas",
                target="ed-kind",
                position="left",
                fallback="skip",
            ),
            _step(
                id="fc-selectores",
                title="4 · Selectores y motivo",
                body=(
                    "<p>Rellena solo lo que necesites: IP/CIDR, puertos, protocolo, dominio o "
                    "categoría. Escribe un motivo concreto; es lo que leerás en cada decisión.</p>"
                ),
                section="Flujo · reglas",
                view="reglas",
                target="ed-dst",
                position="left",
                fallback="skip",
            ),
            _step(
                id="fc-guardar-borrador",
                title="5 · Añade al borrador",
                body=(
                    "<p>El botón de envío escribe la regla en el borrador. Revisa el listado y la "
                    "validación: si hay errores, se muestran junto al campo.</p>"
                ),
                section="Flujo · reglas",
                view="reglas",
                target="ed-submit",
                position="left",
                cleanup=["[data-testid='stDialog'] button[aria-label='Close']"],
                fallback="skip",
            ),
            _step(
                id="fc-revision",
                title="6 · Guarda una revisión",
                body=(
                    "<p><strong>Guardar revisión</strong> congela el borrador con un mensaje y le "
                    "asigna un número inmutable. A partir de ahí puedes simularla y aplicarla.</p>"
                ),
                section="Flujo · reglas",
                view="reglas",
                tab=0,
                target="save-rev",
                position="bottom",
                fallback="skip",
            ),
            _step(
                id="fc-fin",
                title="7 · Siguiente paso: simular",
                body=(
                    "<p>Antes de aplicar, pasa por <strong>Simulación</strong>. Verás cuántas "
                    "decisiones cambian y qué se podrá traducir a nftables.</p>"
                ),
                section="Flujo · reglas",
                view="reglas",
                tab=0,
                position="center",
                fallback="center",
            ),
        ],
    },
    {
        "id": "flujo-simular",
        "level": 3,
        "title": "Flujo: simular antes de aplicar",
        "section": "Flujo · simulación",
        "summary": "Comparar el borrador con la revisión base y leer el plan.",
        "view": "reglas",
        "steps": [
            _step(
                id="fs-panel",
                title="1 · Abre Simulación",
                body=(
                    "<p>Es la pestaña que responde «¿qué cambiaría si guardo esto?» sin tocar la red."
                    "</p>"
                ),
                section="Flujo · simulación",
                view="reglas",
                tab=1,
                target="sim-panel",
                position="bottom",
            ),
            _step(
                id="fs-fuente",
                title="2 · Elige fuente y base",
                body=(
                    "<p>La fuente aporta el tráfico de prueba; la base es la revisión contra la que "
                    "comparas. Con pocos datos el impacto es indicativo, no una medición.</p>"
                ),
                section="Flujo · simulación",
                view="reglas",
                tab=1,
                target="sim-source",
                position="bottom",
                fallback="skip",
            ),
            _step(
                id="fs-ejecuta",
                title="3 · Simula",
                body=(
                    "<p>Un clic calcula impacto, plan y validación. El resultado queda ligado a la "
                    "fuente y al borrador: si cambian, se marca obsoleto.</p>"
                ),
                section="Flujo · simulación",
                view="reglas",
                tab=1,
                target="sim-run",
                position="bottom",
            ),
            _step(
                id="fs-lee",
                title="4 · Lee el impacto",
                body=(
                    "<p>Fíjate en las excepciones: una blacklist amplia con una whitelist específica "
                    "debe mantener accesible el endpoint permitido.</p>"
                ),
                section="Flujo · simulación",
                view="reglas",
                tab=1,
                target="sim-impact",
                position="left",
                fallback="skip",
            ),
            _step(
                id="fs-plan",
                title="5 · Contrasta con el plan",
                body=(
                    "<p>Lo que no se pueda aplicar fielmente quedará fuera del plan con su motivo. "
                    "Decide si eso es aceptable antes de pasar a Aplicación.</p>"
                ),
                section="Flujo · simulación",
                view="reglas",
                tab=1,
                target="sim-plan",
                position="left",
                fallback="skip",
            ),
        ],
    },
    {
        "id": "flujo-aplicar-revertir",
        "level": 3,
        "title": "Flujo: aplicar, verificar y revertir",
        "section": "Flujo · aplicación",
        "summary": "El ciclo con efecto real, paso a paso y con las comprobaciones a la vista.",
        "view": "reglas",
        "steps": [
            _step(
                id="fa-prepara",
                title="1 · Comprueba el laboratorio",
                body=(
                    f"<p>Este flujo cambia el filtro de red del namespace autorizado. Antes de nada, "
                    f"consulta el estado y lee las comprobaciones.{ACCION_REAL}</p>"
                ),
                section="Flujo · aplicación",
                view="reglas",
                tab=2,
                target="ap-status",
                position="bottom",
            ),
            _step(
                id="fa-previsualiza",
                title="2 · Previsualiza la revisión",
                body=(
                    "<p>Elige la revisión guardada y previsualiza. Si el estado efectivo cambia entre "
                    "la previsualización y la confirmación, la operación se invalida.</p>"
                ),
                section="Flujo · aplicación",
                view="reglas",
                tab=2,
                target="ap-preview",
                position="left",
                fallback="skip",
            ),
            _step(
                id="fa-confirma",
                title="3 · Confirma (o no)",
                body=(
                    "<p>La confirmación es el único punto con efecto real. Revisa revisión, ámbito y "
                    "plan en el diálogo antes de aceptar.</p>"
                ),
                section="Flujo · aplicación",
                view="reglas",
                tab=2,
                target="net-confirm",
                position="left",
                fallback="skip",
            ),
            _step(
                id="fa-verifica",
                title="4 · Verifica con conexiones nuevas",
                body=(
                    "<p>«Verificar conectividad» lanza sondas: la excepción sigue accesible, el "
                    "destino bloqueado falla y el control externo sigue llegando. Es la diferencia "
                    "entre decidir y comprobar.</p>"
                ),
                section="Flujo · aplicación",
                view="reglas",
                tab=2,
                target="verify-run",
                position="left",
                fallback="skip",
            ),
            _step(
                id="fa-revierte",
                title="5 · Revierte",
                body=(
                    "<p>Si algo no cuadra, revierte a la revisión efectiva anterior y vuelve a "
                    "verificar. La recuperación es parte del flujo normal, no un fracaso.</p>"
                ),
                section="Flujo · aplicación",
                view="reglas",
                tab=2,
                target="ap-rollback",
                position="left",
                fallback="skip",
            ),
            _step(
                id="fa-historial",
                title="6 · Deja constancia",
                body=(
                    "<p>En <strong>Historial</strong> queda qué se aplicó, cuándo y con qué "
                    "resultado. Eso es lo que podrás enseñar mañana.</p>"
                ),
                section="Flujo · aplicación",
                view="reglas",
                tab=3,
                target="history-ops",
                position="top",
                fallback="skip",
            ),
        ],
    },
]
