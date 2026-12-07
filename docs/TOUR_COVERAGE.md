# Matriz de cobertura de los tutoriales

> Generado por `scripts/tour_matrix.py` desde `src/aigate/dashboard/tour_content.py`.
> No editar a mano: cambia el contenido y vuelve a generarlo.

Tutoriales: **10** · pasos: **88** · funcionalidades: **87**.

| Sección | Funcionalidad | Elemento | Tutorial asociado | Paso | Estado |
|---|---|---|---|---|---|
| Marco | Marca de la consola | `brand` | `intro` (Introducción) | 2 · `intro-sidebar` | Cubierto |
| Marco | Enlace a Tráfico | `nav-*` | `intro` (Introducción) | 3 · `intro-nav` | Cubierto |
| Marco | Enlace a Reglas | `nav-*` | `intro` (Introducción) | 3 · `intro-nav` | Cubierto |
| Marco | Nodo de estado del helper | `sidebar-bottom` | `intro` (Introducción) | 2 · `intro-sidebar` | Cubierto |
| Tráfico | Barra superior y chips | `topbar` | `intro` (Introducción) | 4 · `intro-topbar` | Cubierto |
| Tráfico | Cabecera de la vista | `hero-traffic` | `seccion-trafico` (Sección) | 1 · `t-hero` | Cubierto |
| Tráfico | Recargar fuente | `reload` | `seccion-trafico` (Sección) | 1 · `t-hero` | Cubierto |
| Tráfico | Fuente de tráfico | `src_id` | `seccion-trafico` (Sección) | 2 · `t-source` | Cubierto |
| Tráfico | Nombrar perímetro como lab-agent | `manifest_agent` | `seccion-trafico` (Sección) | 3 · `t-manifest` | Cubierto |
| Tráfico | Evidencia ML del modelo E5 | `use_model` | `seccion-trafico` (Sección) | 4 · `t-model` | Cubierto |
| Tráfico | Revisión evaluada (MONITOR) | `monitor_ref` | `seccion-trafico` (Sección) | 5 · `t-monitor-ref` | Cubierto |
| Tráfico | Cargar eventos E6 | `upload` | `seccion-trafico` (Sección) | 6 · `t-upload` | Cubierto |
| Tráfico | Filtros por dimensión | `f_*` | `seccion-trafico` (Sección) | 7 · `t-filters` | Cubierto |
| Tráfico | Filtro de intervalo temporal | `f_time_*` | `seccion-trafico` (Sección) | 8 · `t-time` | Cubierto |
| Tráfico | Tabla de eventos y decisiones | `panel-traffic` | `seccion-trafico` (Sección) | 9 · `t-table` | Cubierto |
| Tráfico | Paginación de la tabla | `t_page` | `seccion-trafico` (Sección) | 10 · `t-pager` | Cubierto |
| Tráfico | Inspeccionar evento | `detail_event` | `seccion-trafico` (Sección) | 10 · `t-pager` | Cubierto |
| Tráfico | Detalle explicable del evento | `panel-events-detail` | `seccion-trafico` (Sección) | 11 · `t-detail` | Cubierto |
| Tráfico | Traza de evaluación | `trace` | `seccion-trafico` (Sección) | 12 · `t-trace` | Cubierto |
| Tráfico | Resumen de decisiones | `panel-policy-summary` | `seccion-trafico` (Sección) | 13 · `t-summary` | Cubierto |
| Tráfico | Tarjetas de totales | `metrics` | `intro` (Introducción) | 5 · `intro-metrics` | Cubierto |
| Tráfico | Replay histórico | `panel-events-replay` | `seccion-trafico` (Sección) | 14 · `t-replay` | Cubierto |
| Tráfico | Velocidad del replay | `rp_speed_label` | `seccion-trafico` (Sección) | 14 · `t-replay` | Cubierto |
| Tráfico | Iniciar replay | `rp_start` | `seccion-trafico` (Sección) | 14 · `t-replay` | Cubierto |
| Tráfico | Pausar replay | `rp_pause` | `seccion-trafico` (Sección) | 14 · `t-replay` | Cubierto |
| Tráfico | Reiniciar replay | `rp_reset` | `seccion-trafico` (Sección) | 14 · `t-replay` | Cubierto |
| Tráfico | Contexto de ejecución (cgroups v2) | `exec-context` | `seccion-trafico` (Sección) | 15 · `t-context` | Cubierto |
| Reglas | Barra superior con versiones | `topbar` | `seccion-reglas-borrador` (Sección) | 1 · `r-topbar` | Cubierto |
| Reglas | Tarjetas de borrador y revisión | `metrics` | `seccion-reglas-borrador` (Sección) | 2 · `r-metrics` | Cubierto |
| Reglas | Nueva regla | `new_rule` | `seccion-reglas-borrador` (Sección) | 3 · `r-header-actions` | Cubierto |
| Reglas | Guardar revisión | `save_rev` | `seccion-reglas-borrador` (Sección) | 3 · `r-header-actions` | Cubierto |
| Reglas | Pestañas de Reglas | `tabs` | `seccion-reglas-borrador` (Sección) | 4 · `r-tabs` | Cubierto |
| Reglas · borrador | Buscador de reglas | `r_query` | `seccion-reglas-borrador` (Sección) | 5 · `r-query` | Cubierto |
| Reglas · borrador | Filtro por tipo | `r_kinds` | `seccion-reglas-borrador` (Sección) | 5 · `r-query` | Cubierto |
| Reglas · borrador | Selección de regla | `r_selected` | `seccion-reglas-borrador` (Sección) | 6 · `r-selected` | Cubierto |
| Reglas · borrador | Editar regla | `r_edit` | `seccion-reglas-borrador` (Sección) | 7 · `r-edit` | Cubierto |
| Reglas · borrador | Habilitar o deshabilitar regla | `r_toggle` | `seccion-reglas-borrador` (Sección) | 8 · `r-toggle-delete` | Cubierto |
| Reglas · borrador | Eliminar regla | `r_delete` | `seccion-reglas-borrador` (Sección) | 8 · `r-toggle-delete` | Cubierto |
| Reglas · borrador | Listado de reglas del borrador | `panel-rules` | `seccion-reglas-borrador` (Sección) | 9 · `r-panel-rules` | Cubierto |
| Reglas · borrador | Validación y cambios pendientes | `panel-policy-validation` | `seccion-reglas-borrador` (Sección) | 10 · `r-validation` | Cubierto |
| Reglas · borrador | Estado de revisiones | `panel-side-revisions` | `seccion-reglas-borrador` (Sección) | 11 · `r-revisions` | Cubierto |
| Reglas · borrador | Aviso y resolución de conflicto | `panel-policy-conflict` | `seccion-reglas-borrador` (Sección) | 12 · `r-conflict` | Cubierto |
| Editor de regla | Tipo de regla | `ed_kind` | `seccion-reglas-borrador` (Sección) | 13 · `e-open` | Cubierto |
| Editor de regla | Identificador estable | `ed_id` | `seccion-reglas-borrador` (Sección) | 13 · `e-open` | Cubierto |
| Editor de regla | Acción de la regla | `ed_action` | `seccion-reglas-borrador` (Sección) | 13 · `e-open` | Cubierto |
| Editor de regla | Ámbito de aplicación | `ed_scope_mode` | `seccion-reglas-borrador` (Sección) | 14 · `e-scope` | Cubierto |
| Editor de regla | Prioridad | `ed_priority` | `seccion-reglas-borrador` (Sección) | 14 · `e-scope` | Cubierto |
| Editor de regla | Regla habilitada | `ed_enabled` | `seccion-reglas-borrador` (Sección) | 14 · `e-scope` | Cubierto |
| Editor de regla | Motivo | `ed_reason` | `seccion-reglas-borrador` (Sección) | 14 · `e-scope` | Cubierto |
| Editor de regla | Destino IP/CIDR y puertos | `ed_dst_*` | `seccion-reglas-borrador` (Sección) | 15 · `e-selectors` | Cubierto |
| Editor de regla | Protocolo y dirección | `ed_protocol` | `seccion-reglas-borrador` (Sección) | 15 · `e-selectors` | Cubierto |
| Editor de regla | Dominio/SNI y categoría | `ed_domain` | `seccion-reglas-borrador` (Sección) | 15 · `e-selectors` | Cubierto |
| Editor de regla | Umbral ML de la regla | `ed_ml` | `seccion-reglas-borrador` (Sección) | 15 · `e-selectors` | Cubierto |
| Editor de regla | Confirmación de regla sin selectores | `ed_ack_all` | `seccion-reglas-borrador` (Sección) | 15 · `e-selectors` | Cubierto |
| Editor de regla | Añadir o guardar en el borrador | `ed_submit` | `seccion-reglas-borrador` (Sección) | 16 · `e-submit` | Cubierto |
| Diálogos | Confirmar borrado de regla | `del_confirm` | `seccion-reglas-borrador` (Sección) | 8 · `r-toggle-delete` | Cubierto |
| Diálogos | Guardar revisión con mensaje | `save_msg` | `seccion-reglas-borrador` (Sección) | 16 · `e-submit` | Cubierto |
| Diálogos | Restaurar revisión como nueva | `rs_confirm` | `seccion-reglas-historial` (Sección) | 3 · `h-restore` | Cubierto |
| Reglas · simulación | Panel de simulación | `panel-sim` | `seccion-reglas-simulacion` (Sección) | 1 · `s-panel` | Cubierto |
| Reglas · simulación | Fuente de datos de la simulación | `src_id` | `seccion-reglas-simulacion` (Sección) | 2 · `s-inputs` | Cubierto |
| Reglas · simulación | Revisión base | `sim_base` | `seccion-reglas-simulacion` (Sección) | 2 · `s-inputs` | Cubierto |
| Reglas · simulación | Simular borrador | `sim_run` | `seccion-reglas-simulacion` (Sección) | 3 · `s-run` | Cubierto |
| Reglas · simulación | Impacto de la simulación | `panel-sim-impact` | `seccion-reglas-simulacion` (Sección) | 4 · `s-impact` | Cubierto |
| Reglas · simulación | Plan de enforcement | `panel-side-plan` | `seccion-reglas-simulacion` (Sección) | 5 · `s-plan` | Cubierto |
| Reglas · simulación | Tabla de traducibilidad | `plan-table` | `seccion-reglas-simulacion` (Sección) | 6 · `s-plan-table` | Cubierto |
| Reglas · aplicación | Panel de estado del helper | `panel-apply-status` | `seccion-reglas-aplicacion` (Sección) | 1 · `a-status` | Cubierto |
| Reglas · aplicación | Consultar estado del helper | `ap_status` | `seccion-reglas-aplicacion` (Sección) | 2 · `a-status-btn` | Cubierto |
| Reglas · aplicación | Resolver operación pendiente | `resolve_*` | `seccion-reglas-aplicacion` (Sección) | 3 · `a-resolve` | Cubierto |
| Reglas · aplicación | Operaciones de red | `panel-apply-ops` | `seccion-reglas-aplicacion` (Sección) | 4 · `a-ops` | Cubierto |
| Reglas · aplicación | Revisión a aplicar | `ap_rev` | `seccion-reglas-aplicacion` (Sección) | 4 · `a-ops` | Cubierto |
| Reglas · aplicación | Previsualizar aplicación | `ap_preview` | `seccion-reglas-aplicacion` (Sección) | 5 · `a-preview` | Cubierto |
| Reglas · aplicación | Confirmar operación de red | `net-confirm` | `seccion-reglas-aplicacion` (Sección) | 6 · `a-confirm` | Cubierto |
| Reglas · aplicación | Aceptar retirada de reglas | `ack_rm` | `seccion-reglas-aplicacion` (Sección) | 7 · `a-ack` | Cubierto |
| Reglas · aplicación | Revertir aplicación | `ap_rollback` | `seccion-reglas-aplicacion` (Sección) | 8 · `a-rollback` | Cubierto |
| Reglas · aplicación | Retirar filtro AIGate | `ap_cleanup` | `seccion-reglas-aplicacion` (Sección) | 9 · `a-cleanup` | Cubierto |
| Reglas · aplicación | Vincular namespace recreado | `ap_rebind` | `seccion-reglas-aplicacion` (Sección) | 10 · `a-rebind` | Cubierto |
| Reglas · aplicación | Última operación y su petición | `last-op` | `seccion-reglas-aplicacion` (Sección) | 13 · `a-lastop` | Cubierto |
| Reglas · aplicación | Verificación de conectividad | `panel-side-verify` | `seccion-reglas-aplicacion` (Sección) | 11 · `a-verify` | Cubierto |
| Reglas · aplicación | Verificar conectividad | `vf_run` | `seccion-reglas-aplicacion` (Sección) | 11 · `a-verify` | Cubierto |
| Reglas · aplicación | Evidencia completa de la verificación | `evidence-json` | `seccion-reglas-aplicacion` (Sección) | 12 · `a-evidence` | Cubierto |
| Reglas · historial | Historial de revisiones | `panel-history` | `seccion-reglas-historial` (Sección) | 1 · `h-panel` | Cubierto |
| Reglas · historial | Comparar desde | `d_old` | `seccion-reglas-historial` (Sección) | 2 · `h-compare` | Cubierto |
| Reglas · historial | Comparar hasta | `d_new` | `seccion-reglas-historial` (Sección) | 2 · `h-compare` | Cubierto |
| Reglas · historial | Revisión a restaurar | `rs_rev` | `seccion-reglas-historial` (Sección) | 3 · `h-restore` | Cubierto |
| Reglas · historial | Restaurar como revisión nueva | `rs_open` | `seccion-reglas-historial` (Sección) | 3 · `h-restore` | Cubierto |
| Reglas · historial | Operaciones de red registradas | `panel-history-ops` | `seccion-reglas-historial` (Sección) | 4 · `h-ops` | Cubierto |
| Reglas · historial | Recuperaciones del helper | `panel-side-recoveries` | `seccion-reglas-historial` (Sección) | 5 · `h-recoveries` | Cubierto |

## Tutoriales

| Nivel | Tutorial | Pasos | Vista | Resumen |
|---|---|---|---|---|
| Introducción | `intro` · Primeros pasos | 8 | — | Qué es AIGate, cómo se navega y dónde está la ayuda. |
| Sección | `seccion-trafico` · Vista Tráfico | 16 | trafico | Fuentes, filtros, tabla de eventos, detalle explicable, replay y contexto. |
| Sección | `seccion-reglas-borrador` · Reglas · borrador | 16 | reglas | Crear, editar, habilitar y validar reglas, y guardar revisiones. |
| Sección | `seccion-reglas-simulacion` · Reglas · simulación | 6 | reglas | Probar el borrador sobre datos reales y ver el plan antes de aplicar. |
| Sección | `seccion-reglas-aplicacion` · Reglas · aplicación | 13 | reglas | Estado del helper, aplicar con confirmación, verificar, revertir y limpiar. |
| Sección | `seccion-reglas-historial` · Reglas · historial | 5 | reglas | Comparar revisiones, restaurar una anterior y revisar qué pasó. |
| Flujo de trabajo | `flujo-investigar-trafico` · Flujo: investigar qué pasó | 6 | — | De la fuente al detalle explicable de un evento concreto. |
| Flujo de trabajo | `flujo-crear-regla` · Flujo: crear una regla y guardarla | 7 | — | Del editor a una revisión guardada, sin aplicar nada todavía. |
| Flujo de trabajo | `flujo-simular` · Flujo: simular antes de aplicar | 5 | reglas | Comparar el borrador con la revisión base y leer el plan. |
| Flujo de trabajo | `flujo-aplicar-revertir` · Flujo: aplicar, verificar y revertir | 6 | reglas | El ciclo con efecto real, paso a paso y con las comprobaciones a la vista. |
