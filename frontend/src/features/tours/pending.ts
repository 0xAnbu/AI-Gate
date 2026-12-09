/**
 * Inventario de pasos y objetivos del baseline que **todavía no se pueden publicar**.
 *
 * Un paso solo entra en `content.ts` cuando su objetivo existe de verdad en el shell (los 29
 * `data-tour-id` de `anchors.ts`) y la funcionalidad que explica está migrada. Lo que no cumple
 * eso vive aquí: ni el motor lo ve ni el centro de ayuda lo ofrece, así que la consola no finge
 * un tutorial que no puede ejecutar.
 *
 * Cada entrada declara el recorrido, el paso, el objetivo del baseline, el **ticket propietario**
 * y el anclaje que hay que publicar para poder publicar el paso. Las cifras se conservan como
 * invariante: `RECONCILIATION` más `content.ts` suman el inventario del baseline, y
 * `content.test.ts` falla si alguien añade o pierde un paso por el camino.
 */

import type { TourFeature } from './types';

/** Tickets que migran el shell restante; el contenido pendiente se reparte entre ellos. */
export type OwnerTicket = 'T06' | 'T07' | 'T08' | 'T09' | 'T10' | 'T11' | 'T12';

/** Qué migra cada ticket, para leer el reparto sin abrir los tickets. */
export const OWNER_SCOPE: Readonly<Record<OwnerTicket, string>> = {
  T06: 'Tráfico: fuentes, evidencia ML del modelo E5 y sistema',
  T07: 'Tráfico: filtros, detalle del evento y replay',
  T08: 'Reglas: borrador, editor, diálogos y revisiones',
  T09: 'Reglas: simulación (impacto, plan de enforcement y tabla de traducibilidad)',
  T10: 'Reglas: aplicación al namespace, enforcement e historial',
  T11: 'Reglas: verificación de conectividad, evidencia y contexto de ejecución',
  T12: 'Tutoriales completos y cobertura real (incluye el ofrecimiento de primer acceso)',
};

/** Dueños de los pasos pendientes; `T12` no recibe pasos, sino comportamiento del motor. */
export const STEP_OWNERS: readonly OwnerTicket[] = ['T06', 'T07', 'T08', 'T09', 'T10', 'T11'];

/** Un paso del baseline que espera a que exista su objetivo. */
export interface PendingStep {
  readonly tourId: string;
  readonly stepId: string;
  readonly title: string;
  readonly section: string;
  /** Recorrido de nivel 2 al que pertenece (`seccion-trafico`…) o `null` en intro y flujos. */
  readonly view: 'trafico' | 'reglas' | null;
  readonly owner: OwnerTicket;
  /** Objetivos del baseline que el paso resaltaba en Streamlit. */
  readonly baselineTargets: readonly string[];
  /** Anclajes (`data-tour-id`) que hay que publicar antes de poder publicar el paso. */
  readonly anchorsToAdd: readonly string[];
  /**
   * `missing-anchor` = la funcionalidad está migrada y solo falta el anclaje.
   * `missing-feature` = la funcionalidad aún no está migrada (el anclaje sin ella sería un
   * elemento ficticio).
   * `missing-await` = el paso espera a que el operador haga algo y el motor no tiene ese estado.
   */
  readonly blocker: 'missing-anchor' | 'missing-feature' | 'missing-await';
  readonly covers: readonly string[];
}

/** Los pasos pendientes, uno por paso del baseline que no puede ejecutarse hoy. */
export const PENDING_STEPS: readonly PendingStep[] = [
  {
    tourId: 'seccion-trafico',
    stepId: 't-model',
    title: 'Evidencia estadística (opcional)',
    section: 'Tráfico · fuente',
    view: 'trafico',
    owner: 'T06',
    baselineTargets: ['use-model'],
    anchorsToAdd: ['source-use-model'],
    blocker: 'missing-feature',
    covers: ['t-model'],
  },
  {
    tourId: 'seccion-trafico',
    stepId: 't-time',
    title: 'Filtrar por momento',
    section: 'Tráfico · tabla',
    view: 'trafico',
    owner: 'T07',
    baselineTargets: ['time-filter'],
    anchorsToAdd: ['events-time-filter'],
    blocker: 'missing-anchor',
    covers: ['t-time'],
  },
  {
    tourId: 'seccion-reglas-borrador',
    stepId: 'r-metrics',
    title: 'Qué hay y qué está pendiente',
    section: 'Reglas · cabecera',
    view: 'reglas',
    owner: 'T08',
    baselineTargets: ['metrics-reglas'],
    anchorsToAdd: ['rules-metrics'],
    blocker: 'missing-anchor',
    covers: ['r-metrics'],
  },
  {
    tourId: 'seccion-reglas-borrador',
    stepId: 'r-selected',
    title: 'Elegir la regla de trabajo',
    section: 'Reglas · borrador',
    view: 'reglas',
    owner: 'T08',
    baselineTargets: ['rules-selected'],
    anchorsToAdd: ['rules-selection'],
    blocker: 'missing-anchor',
    covers: ['r-selected'],
  },
  {
    tourId: 'seccion-reglas-borrador',
    stepId: 'r-edit',
    title: 'Editar',
    section: 'Reglas · borrador',
    view: 'reglas',
    owner: 'T08',
    baselineTargets: ['rule-edit'],
    anchorsToAdd: ['rules-edit-trigger'],
    blocker: 'missing-anchor',
    covers: ['r-edit'],
  },
  {
    tourId: 'seccion-reglas-borrador',
    stepId: 'r-toggle-delete',
    title: 'Habilitar y eliminar',
    section: 'Reglas · borrador',
    view: 'reglas',
    owner: 'T08',
    baselineTargets: ['rule-toggle'],
    anchorsToAdd: ['rules-toggle-trigger'],
    blocker: 'missing-anchor',
    covers: ['r-toggle', 'r-delete', 'd-delete'],
  },
  {
    tourId: 'seccion-reglas-borrador',
    stepId: 'r-conflict',
    title: 'Si dos pestañas editan a la vez',
    section: 'Reglas · borrador',
    view: 'reglas',
    owner: 'T08',
    baselineTargets: ['conflict'],
    anchorsToAdd: ['rules-conflict'],
    blocker: 'missing-anchor',
    covers: ['r-conflict'],
  },
  {
    tourId: 'seccion-reglas-borrador',
    stepId: 'e-open',
    title: 'El editor, por dentro',
    section: 'Editor de regla',
    view: 'reglas',
    owner: 'T08',
    baselineTargets: ['dialog'],
    anchorsToAdd: ['rule-editor'],
    blocker: 'missing-await',
    covers: ['e-kind', 'e-id', 'e-action'],
  },
  {
    tourId: 'seccion-reglas-borrador',
    stepId: 'e-scope',
    title: 'Ámbito, prioridad y motivo',
    section: 'Editor de regla',
    view: 'reglas',
    owner: 'T08',
    baselineTargets: ['ed-scope'],
    anchorsToAdd: ['rule-editor-scope'],
    blocker: 'missing-anchor',
    covers: ['e-scope', 'e-priority', 'e-enabled', 'e-reason'],
  },
  {
    tourId: 'seccion-reglas-borrador',
    stepId: 'e-selectors',
    title: 'Selectores: cuanto más precisos, mejor',
    section: 'Editor de regla',
    view: 'reglas',
    owner: 'T08',
    baselineTargets: ['ed-dst'],
    anchorsToAdd: ['rule-editor-selectors'],
    blocker: 'missing-anchor',
    covers: ['e-dst', 'e-protocol', 'e-domain', 'e-ml', 'e-ack'],
  },
  {
    tourId: 'seccion-reglas-borrador',
    stepId: 'e-submit',
    title: 'Añadir al borrador',
    section: 'Editor de regla',
    view: 'reglas',
    owner: 'T08',
    baselineTargets: ['ed-submit'],
    anchorsToAdd: ['rule-editor-submit'],
    blocker: 'missing-anchor',
    covers: ['e-submit', 'd-save'],
  },
  {
    tourId: 'seccion-reglas-simulacion',
    stepId: 's-impact',
    title: 'Qué cambiaría',
    section: 'Simulación',
    view: 'reglas',
    owner: 'T09',
    baselineTargets: ['sim-impact'],
    anchorsToAdd: ['sim-impact-panel'],
    blocker: 'missing-anchor',
    covers: ['s-impact'],
  },
  {
    tourId: 'seccion-reglas-simulacion',
    stepId: 's-plan',
    title: 'El plan que llegaría a nftables',
    section: 'Simulación',
    view: 'reglas',
    owner: 'T09',
    baselineTargets: ['sim-plan'],
    anchorsToAdd: ['sim-plan-panel'],
    blocker: 'missing-anchor',
    covers: ['s-plan'],
  },
  {
    tourId: 'seccion-reglas-simulacion',
    stepId: 's-plan-table',
    title: 'La tabla de traducibilidad',
    section: 'Simulación',
    view: 'reglas',
    owner: 'T09',
    baselineTargets: ['plan-table'],
    anchorsToAdd: ['sim-plan-table'],
    blocker: 'missing-anchor',
    covers: ['s-plan-table'],
  },
  {
    tourId: 'seccion-reglas-aplicacion',
    stepId: 'a-status',
    title: 'El estado manda',
    section: 'Aplicación · estado',
    view: 'reglas',
    owner: 'T10',
    baselineTargets: ['apply-status'],
    anchorsToAdd: ['apply-status-panel'],
    blocker: 'missing-anchor',
    covers: ['a-status'],
  },
  {
    tourId: 'seccion-reglas-aplicacion',
    stepId: 'a-status-btn',
    title: 'Consultar el estado',
    section: 'Aplicación · estado',
    view: 'reglas',
    owner: 'T10',
    baselineTargets: ['ap-status'],
    anchorsToAdd: ['apply-status-button'],
    blocker: 'missing-anchor',
    covers: ['a-status-btn'],
  },
  {
    tourId: 'seccion-reglas-aplicacion',
    stepId: 'a-resolve',
    title: 'Operaciones pendientes',
    section: 'Aplicación · operaciones',
    view: 'reglas',
    owner: 'T10',
    baselineTargets: ['resolve'],
    anchorsToAdd: ['apply-pending-ops'],
    blocker: 'missing-feature',
    covers: ['a-resolve'],
  },
  {
    tourId: 'seccion-reglas-aplicacion',
    stepId: 'a-confirm',
    title: 'Confirmar es el paso con efecto real',
    section: 'Aplicación · operaciones',
    view: 'reglas',
    owner: 'T10',
    baselineTargets: ['net-confirm'],
    anchorsToAdd: ['apply-confirm'],
    blocker: 'missing-feature',
    covers: ['a-confirm'],
  },
  {
    tourId: 'seccion-reglas-aplicacion',
    stepId: 'a-ack',
    title: 'Retirar todas las reglas',
    section: 'Aplicación · operaciones',
    view: 'reglas',
    owner: 'T10',
    baselineTargets: ['ack-rm'],
    anchorsToAdd: ['apply-ack-remove'],
    blocker: 'missing-feature',
    covers: ['a-ack'],
  },
  {
    tourId: 'seccion-reglas-aplicacion',
    stepId: 'a-rebind',
    title: 'Namespace recreado',
    section: 'Aplicación · operaciones',
    view: 'reglas',
    owner: 'T10',
    baselineTargets: ['ap-rebind'],
    anchorsToAdd: ['apply-rebind'],
    blocker: 'missing-feature',
    covers: ['a-rebind'],
  },
  {
    tourId: 'seccion-reglas-aplicacion',
    stepId: 'a-verify',
    title: 'Verificar con conexiones nuevas',
    section: 'Aplicación · verificación',
    view: 'reglas',
    owner: 'T11',
    baselineTargets: ['verify'],
    anchorsToAdd: ['apply-verify-panel'],
    blocker: 'missing-anchor',
    covers: ['a-verify', 'a-verify-btn'],
  },
  {
    tourId: 'seccion-reglas-aplicacion',
    stepId: 'a-evidence',
    title: 'La evidencia, en crudo',
    section: 'Aplicación · verificación',
    view: 'reglas',
    owner: 'T11',
    baselineTargets: ['evidence-json'],
    anchorsToAdd: ['apply-verify-evidence'],
    blocker: 'missing-anchor',
    covers: ['a-evidence'],
  },
  {
    tourId: 'seccion-reglas-aplicacion',
    stepId: 'a-lastop',
    title: 'La última operación, exacta',
    section: 'Aplicación · verificación',
    view: 'reglas',
    owner: 'T11',
    baselineTargets: ['last-op'],
    anchorsToAdd: ['apply-last-op'],
    blocker: 'missing-anchor',
    covers: ['a-lastop'],
  },
  {
    tourId: 'seccion-reglas-historial',
    stepId: 'h-compare',
    title: 'Comparar dos revisiones',
    section: 'Historial',
    view: 'reglas',
    owner: 'T10',
    baselineTargets: ['compare-old'],
    anchorsToAdd: ['history-compare-from'],
    blocker: 'missing-anchor',
    covers: ['h-old', 'h-new'],
  },
  {
    tourId: 'seccion-reglas-historial',
    stepId: 'h-restore',
    title: 'Restaurar sin reescribir pasado',
    section: 'Historial',
    view: 'reglas',
    owner: 'T10',
    baselineTargets: ['restore-rev'],
    anchorsToAdd: ['history-restore'],
    blocker: 'missing-anchor',
    covers: ['h-restore-rev', 'h-restore-open', 'd-restore'],
  },
  {
    tourId: 'seccion-reglas-historial',
    stepId: 'h-ops',
    title: 'Operaciones de red',
    section: 'Historial',
    view: 'reglas',
    owner: 'T10',
    baselineTargets: ['history-ops'],
    anchorsToAdd: ['history-ops-panel'],
    blocker: 'missing-anchor',
    covers: ['h-ops'],
  },
  {
    tourId: 'seccion-reglas-historial',
    stepId: 'h-recoveries',
    title: 'Recuperaciones',
    section: 'Historial',
    view: 'reglas',
    owner: 'T10',
    baselineTargets: ['recoveries'],
    anchorsToAdd: ['history-recoveries'],
    blocker: 'missing-feature',
    covers: ['h-recoveries'],
  },
  {
    tourId: 'flujo-crear-regla',
    stepId: 'fc-nueva',
    title: '2 · Pulsa «Nueva regla»',
    section: 'Flujo · reglas',
    view: 'reglas',
    owner: 'T08',
    baselineTargets: ['new-rule'],
    anchorsToAdd: ['rule-editor'],
    blocker: 'missing-await',
    covers: [],
  },
  {
    tourId: 'flujo-crear-regla',
    stepId: 'fc-tipo',
    title: '3 · Tipo y ámbito',
    section: 'Flujo · reglas',
    view: 'reglas',
    owner: 'T08',
    baselineTargets: ['ed-kind'],
    anchorsToAdd: ['rule-editor-kind'],
    blocker: 'missing-anchor',
    covers: [],
  },
  {
    tourId: 'flujo-crear-regla',
    stepId: 'fc-selectores',
    title: '4 · Selectores y motivo',
    section: 'Flujo · reglas',
    view: 'reglas',
    owner: 'T08',
    baselineTargets: ['ed-dst'],
    anchorsToAdd: ['rule-editor-selectors'],
    blocker: 'missing-anchor',
    covers: [],
  },
  {
    tourId: 'flujo-crear-regla',
    stepId: 'fc-guardar-borrador',
    title: '5 · Añade al borrador',
    section: 'Flujo · reglas',
    view: 'reglas',
    owner: 'T08',
    baselineTargets: ['ed-submit'],
    anchorsToAdd: ['rule-editor-submit'],
    blocker: 'missing-anchor',
    covers: [],
  },
  {
    tourId: 'flujo-simular',
    stepId: 'fs-lee',
    title: '4 · Lee el impacto',
    section: 'Flujo · simulación',
    view: 'reglas',
    owner: 'T09',
    baselineTargets: ['sim-impact'],
    anchorsToAdd: ['sim-impact-panel'],
    blocker: 'missing-anchor',
    covers: [],
  },
  {
    tourId: 'flujo-simular',
    stepId: 'fs-plan',
    title: '5 · Contrasta con el plan',
    section: 'Flujo · simulación',
    view: 'reglas',
    owner: 'T09',
    baselineTargets: ['sim-plan'],
    anchorsToAdd: ['sim-plan-panel'],
    blocker: 'missing-anchor',
    covers: [],
  },
  {
    tourId: 'flujo-aplicar-revertir',
    stepId: 'fa-prepara',
    title: '1 · Comprueba el laboratorio',
    section: 'Flujo · aplicación',
    view: 'reglas',
    owner: 'T10',
    baselineTargets: ['ap-status'],
    anchorsToAdd: ['apply-status-button'],
    blocker: 'missing-anchor',
    covers: [],
  },
  {
    tourId: 'flujo-aplicar-revertir',
    stepId: 'fa-confirma',
    title: '3 · Confirma (o no)',
    section: 'Flujo · aplicación',
    view: 'reglas',
    owner: 'T10',
    baselineTargets: ['net-confirm'],
    anchorsToAdd: ['apply-confirm'],
    blocker: 'missing-anchor',
    covers: [],
  },
  {
    tourId: 'flujo-aplicar-revertir',
    stepId: 'fa-verifica',
    title: '4 · Verifica con conexiones nuevas',
    section: 'Flujo · aplicación',
    view: 'reglas',
    owner: 'T11',
    baselineTargets: ['verify-run'],
    anchorsToAdd: ['apply-verify-button'],
    blocker: 'missing-anchor',
    covers: [],
  },
  {
    tourId: 'flujo-aplicar-revertir',
    stepId: 'fa-historial',
    title: '6 · Deja constancia',
    section: 'Flujo · aplicación',
    view: 'reglas',
    owner: 'T10',
    baselineTargets: ['history-ops'],
    anchorsToAdd: ['history-ops-panel'],
    blocker: 'missing-anchor',
    covers: [],
  },
];

/** Funcionalidades del inventario que solo explican pasos pendientes. */
export const PENDING_FEATURES: readonly TourFeature[] = [
  {
    id: 't-model',
    label: 'Evidencia ML del modelo E5',
    view: 'trafico',
  },
  {
    id: 't-time',
    label: 'Filtro de intervalo temporal',
    view: 'trafico',
  },
  {
    id: 'r-metrics',
    label: 'Tarjetas de borrador y revisión',
    view: 'reglas',
  },
  {
    id: 'r-selected',
    label: 'Selección de regla',
    view: 'reglas',
  },
  {
    id: 'r-edit',
    label: 'Editar regla',
    view: 'reglas',
  },
  {
    id: 'r-toggle',
    label: 'Habilitar o deshabilitar regla',
    view: 'reglas',
  },
  {
    id: 'r-delete',
    label: 'Eliminar regla',
    view: 'reglas',
  },
  {
    id: 'r-conflict',
    label: 'Aviso y resolución de conflicto',
    view: 'reglas',
  },
  {
    id: 'e-kind',
    label: 'Tipo de regla',
    view: 'reglas',
  },
  {
    id: 'e-id',
    label: 'Identificador estable',
    view: 'reglas',
  },
  {
    id: 'e-action',
    label: 'Acción de la regla',
    view: 'reglas',
  },
  {
    id: 'e-scope',
    label: 'Ámbito de aplicación',
    view: 'reglas',
  },
  {
    id: 'e-priority',
    label: 'Prioridad',
    view: 'reglas',
  },
  {
    id: 'e-enabled',
    label: 'Regla habilitada',
    view: 'reglas',
  },
  {
    id: 'e-reason',
    label: 'Motivo',
    view: 'reglas',
  },
  {
    id: 'e-dst',
    label: 'Destino IP/CIDR y puertos',
    view: 'reglas',
  },
  {
    id: 'e-protocol',
    label: 'Protocolo y dirección',
    view: 'reglas',
  },
  {
    id: 'e-domain',
    label: 'Dominio/SNI y categoría',
    view: 'reglas',
  },
  {
    id: 'e-ml',
    label: 'Umbral ML de la regla',
    view: 'reglas',
  },
  {
    id: 'e-ack',
    label: 'Confirmación de regla sin selectores',
    view: 'reglas',
  },
  {
    id: 'e-submit',
    label: 'Añadir o guardar en el borrador',
    view: 'reglas',
  },
  {
    id: 'd-delete',
    label: 'Confirmar borrado de regla',
    view: 'reglas',
  },
  {
    id: 'd-save',
    label: 'Guardar revisión con mensaje',
    view: 'reglas',
  },
  {
    id: 'd-restore',
    label: 'Restaurar revisión como nueva',
    view: 'reglas',
  },
  {
    id: 's-impact',
    label: 'Impacto de la simulación',
    view: 'reglas',
  },
  {
    id: 's-plan',
    label: 'Plan de enforcement',
    view: 'reglas',
  },
  {
    id: 's-plan-table',
    label: 'Tabla de traducibilidad',
    view: 'reglas',
  },
  {
    id: 'a-status',
    label: 'Panel de estado del helper',
    view: 'reglas',
  },
  {
    id: 'a-status-btn',
    label: 'Consultar estado del helper',
    view: 'reglas',
  },
  {
    id: 'a-resolve',
    label: 'Resolver operación pendiente',
    view: 'reglas',
  },
  {
    id: 'a-confirm',
    label: 'Confirmar operación de red',
    view: 'reglas',
  },
  {
    id: 'a-ack',
    label: 'Aceptar retirada de reglas',
    view: 'reglas',
  },
  {
    id: 'a-rebind',
    label: 'Vincular namespace recreado',
    view: 'reglas',
  },
  {
    id: 'a-lastop',
    label: 'Última operación y su petición',
    view: 'reglas',
  },
  {
    id: 'a-verify',
    label: 'Verificación de conectividad',
    view: 'reglas',
  },
  {
    id: 'a-verify-btn',
    label: 'Verificar conectividad',
    view: 'reglas',
  },
  {
    id: 'a-evidence',
    label: 'Evidencia completa de la verificación',
    view: 'reglas',
  },
  {
    id: 'h-old',
    label: 'Comparar desde',
    view: 'reglas',
  },
  {
    id: 'h-new',
    label: 'Comparar hasta',
    view: 'reglas',
  },
  {
    id: 'h-restore-rev',
    label: 'Revisión a restaurar',
    view: 'reglas',
  },
  {
    id: 'h-restore-open',
    label: 'Restaurar como revisión nueva',
    view: 'reglas',
  },
  {
    id: 'h-ops',
    label: 'Operaciones de red registradas',
    view: 'reglas',
  },
  {
    id: 'h-recoveries',
    label: 'Recuperaciones del helper',
    view: 'reglas',
  },
];

/**
 * Objetivos del baseline (`TARGETS` de `tour_content.py`): 92 selectores de Streamlit que hoy
 * son un anclaje del shell o un anclaje que hay que publicar. Ni se inventan ni se olvidan.
 */
export interface BaselineTarget {
  readonly id: string;
  readonly anchor: string;
  readonly owner: OwnerTicket | null;
}

export const BASELINE_TARGETS: readonly BaselineTarget[] = [
  { id: 'brand', anchor: 'sidebar-brand', owner: null },
  { id: 'nav-trafico', anchor: 'sidebar-nav', owner: null },
  { id: 'nav-reglas', anchor: 'sidebar-nav', owner: null },
  { id: 'sidebar', anchor: 'sidebar-nav', owner: null },
  { id: 'sidebar-lab', anchor: 'sidebar-status', owner: null },
  { id: 'topbar', anchor: 'topbar-chips', owner: null },
  { id: 'hero-trafico', anchor: 'page-hero', owner: null },
  { id: 'reload', anchor: 'page-hero', owner: null },
  { id: 'metrics-trafico', anchor: 'metrics-strip', owner: null },
  { id: 'panel-source', anchor: 'source-panel', owner: null },
  { id: 'source-select', anchor: 'source-panel', owner: null },
  { id: 'manifest-agent', anchor: 'source-panel', owner: null },
  { id: 'use-model', anchor: 'source-use-model', owner: 'T06' },
  { id: 'monitor-ref', anchor: 'source-panel', owner: null },
  { id: 'upload', anchor: 'source-panel', owner: null },
  { id: 'filters', anchor: 'events-filters', owner: null },
  { id: 'time-filter', anchor: 'events-time-filter', owner: 'T07' },
  { id: 'table', anchor: 'events-table', owner: null },
  { id: 'pager', anchor: 'events-inspector', owner: null },
  { id: 'inspect', anchor: 'events-inspector', owner: null },
  { id: 'detail', anchor: 'detail-panel', owner: null },
  { id: 'trace', anchor: 'detail-panel', owner: null },
  { id: 'summary', anchor: 'summary-panel', owner: null },
  { id: 'replay', anchor: 'replay-panel', owner: null },
  { id: 'replay-speed', anchor: 'replay-panel', owner: null },
  { id: 'replay-start', anchor: 'replay-panel', owner: null },
  { id: 'replay-pause', anchor: 'replay-panel', owner: null },
  { id: 'replay-reset', anchor: 'replay-panel', owner: null },
  { id: 'context', anchor: 'execution-panel', owner: null },
  { id: 'help', anchor: 'tour-help', owner: null },
  { id: 'hero-reglas', anchor: 'page-hero', owner: null },
  { id: 'metrics-reglas', anchor: 'rules-metrics', owner: 'T08' },
  { id: 'new-rule', anchor: 'rule-editor-trigger', owner: null },
  { id: 'save-rev', anchor: 'save-revision-trigger', owner: null },
  { id: 'tabs', anchor: 'rules-tabs', owner: null },
  { id: 'rules-panel', anchor: 'rules-table', owner: null },
  { id: 'rules-query', anchor: 'rules-filters', owner: null },
  { id: 'rules-kinds', anchor: 'rules-filters', owner: null },
  { id: 'rules-selected', anchor: 'rules-selection', owner: 'T08' },
  { id: 'rule-edit', anchor: 'rules-edit-trigger', owner: 'T08' },
  { id: 'rule-toggle', anchor: 'rules-toggle-trigger', owner: 'T08' },
  { id: 'rule-delete', anchor: 'rules-delete-trigger', owner: 'T08' },
  { id: 'revisions', anchor: 'revisions-panel', owner: null },
  { id: 'validation', anchor: 'validation-panel', owner: null },
  { id: 'conflict', anchor: 'rules-conflict', owner: 'T08' },
  { id: 'dialog', anchor: 'rule-editor', owner: 'T08' },
  { id: 'ed-kind', anchor: 'rule-editor-kind', owner: 'T08' },
  { id: 'ed-id', anchor: 'rule-editor-id', owner: 'T08' },
  { id: 'ed-action', anchor: 'rule-editor-action', owner: 'T08' },
  { id: 'ed-scope', anchor: 'rule-editor-scope', owner: 'T08' },
  { id: 'ed-priority', anchor: 'rule-editor-priority', owner: 'T08' },
  { id: 'ed-enabled', anchor: 'rule-editor-enabled', owner: 'T08' },
  { id: 'ed-reason', anchor: 'rule-editor-reason', owner: 'T08' },
  { id: 'ed-dst', anchor: 'rule-editor-selectors', owner: 'T08' },
  { id: 'ed-protocol', anchor: 'rule-editor-protocol', owner: 'T08' },
  { id: 'ed-domain', anchor: 'rule-editor-domain', owner: 'T08' },
  { id: 'ed-ml', anchor: 'rule-editor-ml', owner: 'T08' },
  { id: 'ed-ack', anchor: 'rule-editor-ack', owner: 'T08' },
  { id: 'ed-submit', anchor: 'rule-editor-submit', owner: 'T08' },
  { id: 'del-confirm', anchor: 'rules-delete-confirm', owner: 'T08' },
  { id: 'save-msg', anchor: 'rules-save-dialog', owner: 'T08' },
  { id: 'save-confirm', anchor: 'rules-save-confirm', owner: 'T08' },
  { id: 'rs-confirm', anchor: 'history-restore-confirm', owner: 'T10' },
  { id: 'sim-panel', anchor: 'simulation-panel', owner: null },
  { id: 'sim-source', anchor: 'simulation-panel', owner: null },
  { id: 'sim-base', anchor: 'simulation-panel', owner: null },
  { id: 'sim-run', anchor: 'simulation-panel', owner: null },
  { id: 'sim-impact', anchor: 'sim-impact-panel', owner: 'T09' },
  { id: 'sim-plan', anchor: 'sim-plan-panel', owner: 'T09' },
  { id: 'plan-table', anchor: 'sim-plan-table', owner: 'T09' },
  { id: 'apply-status', anchor: 'apply-status-panel', owner: 'T10' },
  { id: 'ap-status', anchor: 'apply-status-button', owner: 'T10' },
  { id: 'apply-ops', anchor: 'apply-panel', owner: null },
  { id: 'ap-rev', anchor: 'apply-panel', owner: null },
  { id: 'ap-preview', anchor: 'apply-panel', owner: null },
  { id: 'net-confirm', anchor: 'apply-confirm', owner: 'T10' },
  { id: 'ack-rm', anchor: 'apply-ack-remove', owner: 'T10' },
  { id: 'ap-rollback', anchor: 'apply-panel', owner: null },
  { id: 'ap-cleanup', anchor: 'apply-panel', owner: null },
  { id: 'ap-rebind', anchor: 'apply-rebind', owner: 'T10' },
  { id: 'resolve', anchor: 'apply-pending-ops', owner: 'T10' },
  { id: 'last-op', anchor: 'apply-last-op', owner: 'T11' },
  { id: 'verify', anchor: 'apply-verify-panel', owner: 'T11' },
  { id: 'verify-run', anchor: 'apply-verify-button', owner: 'T11' },
  { id: 'evidence-json', anchor: 'apply-verify-evidence', owner: 'T11' },
  { id: 'history', anchor: 'history-table', owner: null },
  { id: 'compare-old', anchor: 'history-compare-from', owner: 'T10' },
  { id: 'compare-new', anchor: 'history-compare-to', owner: 'T10' },
  { id: 'restore-rev', anchor: 'history-restore', owner: 'T10' },
  { id: 'restore-open', anchor: 'history-restore-open', owner: 'T10' },
  { id: 'history-ops', anchor: 'history-ops-panel', owner: 'T10' },
  { id: 'recoveries', anchor: 'history-recoveries', owner: 'T10' },
];

/**
 * Inventario del baseline (`tour_content.py`), copiado literalmente: es contra esto contra lo que
 * se reconcilian `content.ts` y `pending.ts`. Un paso que desaparezca de los dos lados rompe
 * `content.test.ts`; no hay forma de «arreglarlo» borrando la fila.
 */
export interface BaselineTour {
  readonly id: string;
  readonly level: 1 | 2 | 3;
  readonly title: string;
  readonly section: string;
  readonly summary: string;
  readonly view: 'trafico' | 'reglas' | null;
  readonly stepIds: readonly string[];
}

export const BASELINE_TOURS: readonly BaselineTour[] = [
  {
    id: 'intro',
    level: 1,
    title: 'Primeros pasos',
    section: 'Introducción',
    summary: 'Qué es AIGate, cómo se navega y dónde está la ayuda.',
    view: null,
    stepIds: [
      'intro-que-es',
      'intro-sidebar',
      'intro-nav',
      'intro-topbar',
      'intro-metrics',
      'intro-help',
      'intro-seguridad',
      'intro-fin',
    ],
  },
  {
    id: 'seccion-trafico',
    level: 2,
    title: 'Vista Tráfico',
    section: 'Tráfico',
    summary: 'Fuentes, filtros, tabla de eventos, detalle explicable, replay y contexto.',
    view: 'trafico',
    stepIds: [
      't-hero',
      't-source',
      't-manifest',
      't-model',
      't-monitor-ref',
      't-upload',
      't-filters',
      't-time',
      't-table',
      't-pager',
      't-detail',
      't-trace',
      't-summary',
      't-replay',
      't-context',
      't-cierre',
    ],
  },
  {
    id: 'seccion-reglas-borrador',
    level: 2,
    title: 'Reglas · borrador',
    section: 'Reglas',
    summary: 'Crear, editar, habilitar y validar reglas, y guardar revisiones.',
    view: 'reglas',
    stepIds: [
      'r-topbar',
      'r-metrics',
      'r-header-actions',
      'r-tabs',
      'r-query',
      'r-selected',
      'r-edit',
      'r-toggle-delete',
      'r-panel-rules',
      'r-validation',
      'r-revisions',
      'r-conflict',
      'e-open',
      'e-scope',
      'e-selectors',
      'e-submit',
    ],
  },
  {
    id: 'seccion-reglas-simulacion',
    level: 2,
    title: 'Reglas · simulación',
    section: 'Simulación',
    summary: 'Probar el borrador sobre datos reales y ver el plan antes de aplicar.',
    view: 'reglas',
    stepIds: ['s-panel', 's-inputs', 's-run', 's-impact', 's-plan', 's-plan-table'],
  },
  {
    id: 'seccion-reglas-aplicacion',
    level: 2,
    title: 'Reglas · aplicación',
    section: 'Aplicación',
    summary: 'Estado del helper, aplicar con confirmación, verificar, revertir y limpiar.',
    view: 'reglas',
    stepIds: [
      'a-status',
      'a-status-btn',
      'a-resolve',
      'a-ops',
      'a-preview',
      'a-confirm',
      'a-ack',
      'a-rollback',
      'a-cleanup',
      'a-rebind',
      'a-verify',
      'a-evidence',
      'a-lastop',
    ],
  },
  {
    id: 'seccion-reglas-historial',
    level: 2,
    title: 'Reglas · historial',
    section: 'Historial',
    summary: 'Comparar revisiones, restaurar una anterior y revisar qué pasó.',
    view: 'reglas',
    stepIds: ['h-panel', 'h-compare', 'h-restore', 'h-ops', 'h-recoveries'],
  },
  {
    id: 'flujo-investigar-trafico',
    level: 3,
    title: 'Flujo: investigar qué pasó',
    section: 'Flujo · investigación',
    summary: 'De la fuente al detalle explicable de un evento concreto.',
    view: null,
    stepIds: ['fi-fuente', 'fi-filtra', 'fi-inspecciona', 'fi-razona', 'fi-replay', 'fi-siguiente'],
  },
  {
    id: 'flujo-crear-regla',
    level: 3,
    title: 'Flujo: crear una regla y guardarla',
    section: 'Flujo · reglas',
    summary: 'Del editor a una revisión guardada, sin aplicar nada todavía.',
    view: null,
    stepIds: [
      'fc-abrir',
      'fc-nueva',
      'fc-tipo',
      'fc-selectores',
      'fc-guardar-borrador',
      'fc-revision',
      'fc-fin',
    ],
  },
  {
    id: 'flujo-simular',
    level: 3,
    title: 'Flujo: simular antes de aplicar',
    section: 'Flujo · simulación',
    summary: 'Comparar el borrador con la revisión base y leer el plan.',
    view: 'reglas',
    stepIds: ['fs-panel', 'fs-fuente', 'fs-ejecuta', 'fs-lee', 'fs-plan'],
  },
  {
    id: 'flujo-aplicar-revertir',
    level: 3,
    title: 'Flujo: aplicar, verificar y revertir',
    section: 'Flujo · aplicación',
    summary: 'El ciclo con efecto real, paso a paso y con las comprobaciones a la vista.',
    view: 'reglas',
    stepIds: [
      'fa-prepara',
      'fa-previsualiza',
      'fa-confirma',
      'fa-verifica',
      'fa-revierte',
      'fa-historial',
    ],
  },
];

/** Las 87 funcionalidades del inventario, en su orden. */
export const BASELINE_FEATURE_IDS: readonly string[] = [
  'brand',
  'nav-trafico',
  'nav-reglas',
  'sidebar-lab',
  't-topbar',
  't-hero',
  't-reload',
  't-source',
  't-manifest-agent',
  't-model',
  't-monitor-ref',
  't-upload',
  't-filters',
  't-time',
  't-table',
  't-pager',
  't-inspect',
  't-detail',
  't-trace',
  't-summary',
  't-metrics',
  't-replay',
  't-replay-speed',
  't-replay-start',
  't-replay-pause',
  't-replay-reset',
  't-context',
  'r-topbar',
  'r-metrics',
  'r-new-rule',
  'r-save-rev',
  'r-tabs',
  'r-query',
  'r-kinds',
  'r-selected',
  'r-edit',
  'r-toggle',
  'r-delete',
  'r-panel-rules',
  'r-validation',
  'r-revisions',
  'r-conflict',
  'e-kind',
  'e-id',
  'e-action',
  'e-scope',
  'e-priority',
  'e-enabled',
  'e-reason',
  'e-dst',
  'e-protocol',
  'e-domain',
  'e-ml',
  'e-ack',
  'e-submit',
  'd-delete',
  'd-save',
  'd-restore',
  's-panel',
  's-source',
  's-base',
  's-run',
  's-impact',
  's-plan',
  's-plan-table',
  'a-status',
  'a-status-btn',
  'a-resolve',
  'a-ops',
  'a-rev',
  'a-preview',
  'a-confirm',
  'a-ack',
  'a-rollback',
  'a-cleanup',
  'a-rebind',
  'a-lastop',
  'a-verify',
  'a-verify-btn',
  'a-evidence',
  'h-panel',
  'h-old',
  'h-new',
  'h-restore-rev',
  'h-restore-open',
  'h-ops',
  'h-recoveries',
];

/** Anclaje que hay que publicar, para qué y de quién es. */
export interface PendingAnchor {
  readonly anchor: string;
  readonly owner: OwnerTicket;
  readonly reason: string;
}

/**
 * Los 45 anclajes que faltan, con el motivo concreto. `anchorsToAdd` de cada paso apunta aquí:
 * quien abra el ticket sabe qué elemento anclar y por qué no se puede fingir antes.
 */
export const PENDING_ANCHORS: readonly PendingAnchor[] = [
  {
    anchor: 'source-use-model',
    owner: 'T06',
    reason:
      'El interruptor existe pero está deshabilitado: el contrato no publica si hay bundle E5. Primero se publica la disponibilidad del modelo y se habilita el control; entonces se ancla en el propio interruptor.',
  },
  {
    anchor: 'events-time-filter',
    owner: 'T07',
    reason:
      'El control de intervalo es un RangeSlider hermano de la fila de facetas, sin anclaje propio: el anclaje va en el contenedor del control, no en la fila de filtros por faceta.',
  },
  {
    anchor: 'rules-metrics',
    owner: 'T08',
    reason:
      'La tira de métricas de Reglas se pinta sin `data-tour-id`; hoy el único anclaje de la cabecera son los chips (`rules-chips`).',
  },
  {
    anchor: 'rules-selection',
    owner: 'T08',
    reason:
      'El selector de la regla de trabajo vive bajo la tabla del borrador, fuera de `rules-table`.',
  },
  {
    anchor: 'rules-edit-trigger',
    owner: 'T08',
    reason: 'El botón «Editar» de la regla seleccionada no está anclado.',
  },
  {
    anchor: 'rules-toggle-trigger',
    owner: 'T08',
    reason: 'El botón «Habilitar/Deshabilitar» de la regla seleccionada no está anclado.',
  },
  {
    anchor: 'rules-delete-trigger',
    owner: 'T08',
    reason: 'El botón «Eliminar» de la regla seleccionada no está anclado.',
  },
  {
    anchor: 'rules-conflict',
    owner: 'T08',
    reason:
      'El panel de conflicto de guardado existe (`panel-policy-conflict`) pero solo aparece en un estado de carrera: necesita anclaje condicional.',
  },
  {
    anchor: 'rule-editor',
    owner: 'T08',
    reason:
      'El diálogo del editor existe (`rule-editor`) pero no está anclado y el motor no puede abrirlo: el paso necesita el estado «espera a que el operador abra el editor» que el baseline tenía (`await`).',
  },
  { anchor: 'rule-editor-kind', owner: 'T08', reason: 'Campo del editor abierto: sin anclaje.' },
  { anchor: 'rule-editor-id', owner: 'T08', reason: 'Campo del editor abierto: sin anclaje.' },
  { anchor: 'rule-editor-action', owner: 'T08', reason: 'Campo del editor abierto: sin anclaje.' },
  { anchor: 'rule-editor-scope', owner: 'T08', reason: 'Campo del editor abierto: sin anclaje.' },
  {
    anchor: 'rule-editor-priority',
    owner: 'T08',
    reason: 'Campo del editor abierto: sin anclaje.',
  },
  { anchor: 'rule-editor-enabled', owner: 'T08', reason: 'Campo del editor abierto: sin anclaje.' },
  { anchor: 'rule-editor-reason', owner: 'T08', reason: 'Campo del editor abierto: sin anclaje.' },
  {
    anchor: 'rule-editor-selectors',
    owner: 'T08',
    reason: 'Selectores del editor abierto: sin anclaje.',
  },
  {
    anchor: 'rule-editor-protocol',
    owner: 'T08',
    reason: 'Campo del editor abierto: sin anclaje.',
  },
  { anchor: 'rule-editor-domain', owner: 'T08', reason: 'Campo del editor abierto: sin anclaje.' },
  { anchor: 'rule-editor-ml', owner: 'T08', reason: 'Campo del editor abierto: sin anclaje.' },
  {
    anchor: 'rule-editor-ack',
    owner: 'T08',
    reason: 'Confirmación del editor abierto: sin anclaje.',
  },
  { anchor: 'rule-editor-submit', owner: 'T08', reason: 'Botón del editor abierto: sin anclaje.' },
  {
    anchor: 'rules-delete-confirm',
    owner: 'T08',
    reason:
      'Diálogo de confirmación de borrado: sin anclaje y sin poder abrirse desde el tutorial.',
  },
  {
    anchor: 'rules-save-dialog',
    owner: 'T08',
    reason: 'Diálogo de guardado de revisión: sin anclaje; el motor no puede abrirlo.',
  },
  { anchor: 'rules-save-confirm', owner: 'T08', reason: 'Confirmación de guardado: sin anclaje.' },
  {
    anchor: 'history-restore-confirm',
    owner: 'T10',
    reason: 'Confirmación de restauración: sin anclaje; el motor no puede abrirla.',
  },
  {
    anchor: 'sim-impact-panel',
    owner: 'T09',
    reason: 'El panel de impacto es hermano del panel de simulación y no está anclado.',
  },
  {
    anchor: 'sim-plan-panel',
    owner: 'T09',
    reason: 'El panel del plan de enforcement no está anclado.',
  },
  { anchor: 'sim-plan-table', owner: 'T09', reason: 'La tabla de traducibilidad no está anclada.' },
  {
    anchor: 'apply-status-panel',
    owner: 'T10',
    reason:
      'El panel de estado del helper (`panel-apply-status`) no está anclado: el anclaje publicado (`apply-panel`) es el de operaciones de red.',
  },
  {
    anchor: 'apply-status-button',
    owner: 'T10',
    reason: 'El botón de consulta de estado no está anclado.',
  },
  {
    anchor: 'apply-confirm',
    owner: 'T10',
    reason:
      'La confirmación de la operación de red no está migrada: no hay diálogo de confirmación con token de estado.',
  },
  {
    anchor: 'apply-ack-remove',
    owner: 'T10',
    reason: 'La marca de aceptación de retirada de todas las reglas no está migrada.',
  },
  {
    anchor: 'apply-rebind',
    owner: 'T10',
    reason: 'La revinculación de un namespace recreado no está migrada.',
  },
  {
    anchor: 'apply-pending-ops',
    owner: 'T10',
    reason:
      'La resolución de operaciones pendientes (`resolve_*`) no está migrada: ni el panel ni el botón existen todavía.',
  },
  {
    anchor: 'apply-last-op',
    owner: 'T11',
    reason: 'El panel «última operación» (`panel-events-lastop`) no está anclado.',
  },
  {
    anchor: 'apply-verify-panel',
    owner: 'T11',
    reason: 'El panel de verificación de conectividad (`panel-side-verify`) no está anclado.',
  },
  {
    anchor: 'apply-verify-button',
    owner: 'T11',
    reason: 'El botón de verificación de conectividad no está anclado.',
  },
  {
    anchor: 'apply-verify-evidence',
    owner: 'T11',
    reason: 'La evidencia JSON de la verificación no está anclada.',
  },
  {
    anchor: 'history-compare-from',
    owner: 'T10',
    reason: 'El selector «Comparar desde» del historial no está anclado.',
  },
  {
    anchor: 'history-compare-to',
    owner: 'T10',
    reason: 'El selector «Comparar hasta» del historial no está anclado.',
  },
  {
    anchor: 'history-restore',
    owner: 'T10',
    reason: 'El selector de revisión a restaurar no está anclado.',
  },
  {
    anchor: 'history-restore-open',
    owner: 'T10',
    reason: 'El botón «Restaurar como revisión nueva» no está anclado.',
  },
  {
    anchor: 'history-ops-panel',
    owner: 'T10',
    reason: 'El panel de operaciones de red (`panel-history-ops`) no está anclado.',
  },
  {
    anchor: 'history-recoveries',
    owner: 'T10',
    reason: 'El panel de recuperaciones del helper no está migrado ni anclado.',
  },
];

/**
 * Comportamiento del baseline que no es un paso de ningún recorrido y tampoco está migrado.
 *
 * Vive aquí por la misma razón que los pasos pendientes: para que un hueco declarado no se
 * confunda con una decisión. Cada entrada dice qué hace el baseline, con su referencia, por qué no
 * está y qué hace falta para entregarlo.
 */
export interface PendingBehaviour {
  readonly id: string;
  readonly title: string;
  readonly owner: OwnerTicket;
  /** Dónde está en el baseline, con fichero y líneas. */
  readonly baseline: string;
  readonly reason: string;
  readonly blocker: string;
}

export const PENDING_BEHAVIOURS: readonly PendingBehaviour[] = [
  {
    id: 'first-access-offer',
    title: 'Ofrecimiento de primer acceso',
    owner: 'T12',
    baseline: 'tour_runtime.js:376-405 (maybeOffer/showOffer) · entry(intro.id).offered persistido',
    reason:
      'El baseline ofrece la introducción en el primer acceso (a los 700 ms) y el tutorial de la sección al entrar en una vista, con la marca `offered` guardada en el navegador. Aquí la declaración existe y se valida en el registro (`offered`, solo nivel 1 y 2), pero la tarjeta no se pinta: es un elemento fijo nuevo y el criterio visual congelado de T04 («sin elementos fijos inesperados», `e2e/run.mjs`) solo admite la barra lateral y el botón de ayuda, así que no puede entrar sin extender ese criterio con autorización.',
    blocker:
      'Requiere ampliar el criterio de aceptación visual de T04; lo entrega T12 junto con la cobertura completa de tutoriales.',
  },
];

/** Cifras del baseline, verificadas sobre `tour_content.py` (10 / 88 / 87 / 92). */
export const RECONCILIATION = {
  tours: 10,
  steps: 88,
  features: 87,
  targets: 92,
} as const;
