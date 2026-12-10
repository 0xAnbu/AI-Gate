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
  T06: 'Tráfico: fuentes y sistema',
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
  /** Objetivos del baseline que el paso resaltaba en la consola heredada. */
  readonly baselineTargets: readonly string[];
  /** Anclajes (`data-tour-id`) que hay que publicar antes de poder publicar el paso. */
  readonly anchorsToAdd: readonly string[];
  /**
   * `missing-anchor` = la funcionalidad está migrada y solo falta el anclaje.
   * `missing-feature` = la funcionalidad aún no está migrada (el anclaje sin ella sería un
   * elemento ficticio).
   * `missing-await` = el paso espera a que se abra un diálogo que el motor abre con una acción
   * segura (`open-rule-editor`).
   * `missing-state` = el elemento solo existe después de una operación que el motor no ejecuta
   * (un conflicto 409 real): el paso espera a que el operador lo tenga delante.
   */
  readonly blocker: 'missing-anchor' | 'missing-feature' | 'missing-await' | 'missing-state';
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
    // El conmutador manual que el paso resaltaba ya no existe: la probabilidad del clasificador la
    // calcula siempre el servidor con su bundle fijo y se pinta en la columna «Prob. IA (ML)».
    blocker: 'missing-feature',
    covers: ['t-model'],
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
    // El aviso existe (`ConflictDialog` en `pages/reglas/RuleDialogs.tsx`), pero solo después de
    // que el almacén rechace una escritura por concurrencia (409). Un tutorial no escribe, así que
    // no puede provocarlo, y el aviso es un modal: publicar el paso obligaría a resaltar un
    // objetivo tapado. Se queda declarado con su dueño en lugar de fingirse ejecutable.
    blocker: 'missing-state',
    covers: ['r-conflict'],
  },
];

/** Funcionalidades del inventario que solo explican pasos pendientes. */
export const PENDING_FEATURES: readonly TourFeature[] = [
  {
    id: 't-model',
    label: 'Evidencia ML del modelo de clasificación',
    view: 'trafico',
  },
  {
    id: 'r-conflict',
    label: 'Aviso y resolución de conflicto',
    view: 'reglas',
  },
];

/**
 * Objetivos del baseline (`TARGETS` de `tour_content.py`): 92 selectores de la consola heredada que hoy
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
  // El conmutador de evidencia ML desapareció: la probabilidad la publica siempre el servidor con
  // su bundle fijo, así que el paso del baseline no tiene control que resaltar.
  { id: 'use-model', anchor: 'source-use-model', owner: 'T06' },
  { id: 'monitor-ref', anchor: 'source-panel', owner: null },
  { id: 'upload', anchor: 'source-panel', owner: null },
  { id: 'filters', anchor: 'events-filters', owner: null },
  { id: 'time-filter', anchor: 'events-time-filter', owner: null },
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
  { id: 'metrics-reglas', anchor: 'rules-metrics', owner: null },
  { id: 'new-rule', anchor: 'rule-editor-trigger', owner: null },
  { id: 'save-rev', anchor: 'save-revision-trigger', owner: null },
  { id: 'tabs', anchor: 'rules-tabs', owner: null },
  { id: 'rules-panel', anchor: 'rules-table', owner: null },
  { id: 'rules-query', anchor: 'rules-filters', owner: null },
  { id: 'rules-kinds', anchor: 'rules-filters', owner: null },
  { id: 'rules-selected', anchor: 'rules-selection', owner: null },
  { id: 'rule-edit', anchor: 'rules-edit-trigger', owner: null },
  { id: 'rule-toggle', anchor: 'rules-toggle-trigger', owner: null },
  { id: 'rule-delete', anchor: 'rules-delete-trigger', owner: 'T08' },
  { id: 'revisions', anchor: 'revisions-panel', owner: null },
  { id: 'validation', anchor: 'validation-panel', owner: null },
  { id: 'conflict', anchor: 'rules-conflict', owner: 'T08' },
  { id: 'dialog', anchor: 'rule-editor', owner: null },
  { id: 'ed-kind', anchor: 'rule-editor-kind', owner: null },
  { id: 'ed-id', anchor: 'rule-editor-id', owner: 'T08' },
  { id: 'ed-action', anchor: 'rule-editor-action', owner: 'T08' },
  { id: 'ed-scope', anchor: 'rule-editor-scope', owner: null },
  { id: 'ed-priority', anchor: 'rule-editor-priority', owner: 'T08' },
  { id: 'ed-enabled', anchor: 'rule-editor-enabled', owner: 'T08' },
  { id: 'ed-reason', anchor: 'rule-editor-reason', owner: 'T08' },
  { id: 'ed-dst', anchor: 'rule-editor-selectors', owner: null },
  { id: 'ed-protocol', anchor: 'rule-editor-protocol', owner: 'T08' },
  { id: 'ed-domain', anchor: 'rule-editor-domain', owner: 'T08' },
  { id: 'ed-ml', anchor: 'rule-editor-ml', owner: 'T08' },
  { id: 'ed-ack', anchor: 'rule-editor-ack', owner: 'T08' },
  { id: 'ed-submit', anchor: 'rule-editor-submit', owner: null },
  { id: 'del-confirm', anchor: 'rules-delete-confirm', owner: 'T08' },
  { id: 'save-msg', anchor: 'rules-save-dialog', owner: 'T08' },
  { id: 'save-confirm', anchor: 'rules-save-confirm', owner: 'T08' },
  { id: 'rs-confirm', anchor: 'history-restore-confirm', owner: null },
  { id: 'sim-panel', anchor: 'simulation-panel', owner: null },
  { id: 'sim-source', anchor: 'simulation-panel', owner: null },
  { id: 'sim-base', anchor: 'simulation-panel', owner: null },
  { id: 'sim-run', anchor: 'simulation-panel', owner: null },
  { id: 'sim-impact', anchor: 'sim-impact-panel', owner: null },
  { id: 'sim-plan', anchor: 'sim-plan-panel', owner: null },
  { id: 'plan-table', anchor: 'sim-plan-table', owner: null },
  { id: 'apply-status', anchor: 'apply-status-panel', owner: null },
  { id: 'ap-status', anchor: 'apply-status-button', owner: null },
  { id: 'apply-ops', anchor: 'apply-panel', owner: null },
  { id: 'ap-rev', anchor: 'apply-panel', owner: null },
  { id: 'ap-preview', anchor: 'apply-panel', owner: null },
  { id: 'net-confirm', anchor: 'apply-confirm', owner: null },
  { id: 'ack-rm', anchor: 'apply-ack-remove', owner: null },
  { id: 'ap-rollback', anchor: 'apply-panel', owner: null },
  { id: 'ap-cleanup', anchor: 'apply-panel', owner: null },
  { id: 'ap-rebind', anchor: 'apply-rebind', owner: null },
  { id: 'resolve', anchor: 'apply-pending-ops', owner: null },
  { id: 'last-op', anchor: 'apply-last-op', owner: null },
  { id: 'verify', anchor: 'apply-verify-panel', owner: null },
  { id: 'verify-run', anchor: 'apply-verify-button', owner: null },
  { id: 'evidence-json', anchor: 'apply-verify-evidence', owner: null },
  { id: 'history', anchor: 'history-table', owner: null },
  { id: 'compare-old', anchor: 'history-compare-from', owner: null },
  { id: 'compare-new', anchor: 'history-compare-to', owner: null },
  { id: 'restore-rev', anchor: 'history-restore', owner: null },
  { id: 'restore-open', anchor: 'history-restore-open', owner: null },
  { id: 'history-ops', anchor: 'history-ops-panel', owner: null },
  { id: 'recoveries', anchor: 'history-recoveries', owner: null },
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

/**
 * Los 88 pasos del baseline, uno por fila y en su orden: recorrido, índice, id, objetivo de
 * la consola heredada (`TARGETS`) o `null` cuando el original centraba la tarjeta, lado preferido y las
 * funcionalidades que el paso explica. Copiado literalmente de `tour_content.py`; la matriz de
 * cobertura lo cruza con el contenido publicado, así que un paso perdido o un objetivo sustituido
 * por otro se ven en el acto.
 */
export interface BaselineStep {
  readonly tour: string;
  readonly index: number;
  readonly id: string;
  /** Clave de `TARGETS` del baseline; `null` en los pasos sin objetivo. */
  readonly target: string | null;
  readonly position: 'auto' | 'top' | 'bottom' | 'left' | 'right' | 'center';
  readonly covers: readonly string[];
}

export const BASELINE_STEPS: readonly BaselineStep[] = [
  { tour: 'intro', index: 1, id: 'intro-que-es', target: null, position: 'center', covers: [] },
  {
    tour: 'intro',
    index: 2,
    id: 'intro-sidebar',
    target: 'sidebar',
    position: 'right',
    covers: ['brand', 'sidebar-lab'],
  },
  {
    tour: 'intro',
    index: 3,
    id: 'intro-nav',
    target: 'nav-trafico',
    position: 'right',
    covers: ['nav-trafico', 'nav-reglas'],
  },
  {
    tour: 'intro',
    index: 4,
    id: 'intro-topbar',
    target: 'topbar',
    position: 'bottom',
    covers: ['t-topbar'],
  },
  {
    tour: 'intro',
    index: 5,
    id: 'intro-metrics',
    target: 'metrics-trafico',
    position: 'bottom',
    covers: ['t-metrics'],
  },
  { tour: 'intro', index: 6, id: 'intro-help', target: 'help', position: 'left', covers: [] },
  { tour: 'intro', index: 7, id: 'intro-seguridad', target: null, position: 'center', covers: [] },
  { tour: 'intro', index: 8, id: 'intro-fin', target: null, position: 'center', covers: [] },
  {
    tour: 'seccion-trafico',
    index: 1,
    id: 't-hero',
    target: 'hero-trafico',
    position: 'bottom',
    covers: ['t-hero', 't-reload'],
  },
  {
    tour: 'seccion-trafico',
    index: 2,
    id: 't-source',
    target: 'source-select',
    position: 'left',
    covers: ['t-source'],
  },
  {
    tour: 'seccion-trafico',
    index: 3,
    id: 't-manifest',
    target: 'manifest-agent',
    position: 'left',
    covers: ['t-manifest-agent'],
  },
  {
    tour: 'seccion-trafico',
    index: 4,
    id: 't-model',
    target: 'use-model',
    position: 'left',
    covers: ['t-model'],
  },
  {
    tour: 'seccion-trafico',
    index: 5,
    id: 't-monitor-ref',
    target: 'monitor-ref',
    position: 'left',
    covers: ['t-monitor-ref'],
  },
  {
    tour: 'seccion-trafico',
    index: 6,
    id: 't-upload',
    target: 'upload',
    position: 'left',
    covers: ['t-upload'],
  },
  {
    tour: 'seccion-trafico',
    index: 7,
    id: 't-filters',
    target: 'filters',
    position: 'bottom',
    covers: ['t-filters'],
  },
  {
    tour: 'seccion-trafico',
    index: 8,
    id: 't-time',
    target: 'time-filter',
    position: 'bottom',
    covers: ['t-time'],
  },
  {
    tour: 'seccion-trafico',
    index: 9,
    id: 't-table',
    target: 'table',
    position: 'top',
    covers: ['t-table'],
  },
  {
    tour: 'seccion-trafico',
    index: 10,
    id: 't-pager',
    target: 'pager',
    position: 'top',
    covers: ['t-pager', 't-inspect'],
  },
  {
    tour: 'seccion-trafico',
    index: 11,
    id: 't-detail',
    target: 'detail',
    position: 'left',
    covers: ['t-detail'],
  },
  {
    tour: 'seccion-trafico',
    index: 12,
    id: 't-trace',
    target: 'trace',
    position: 'left',
    covers: ['t-trace'],
  },
  {
    tour: 'seccion-trafico',
    index: 13,
    id: 't-summary',
    target: 'summary',
    position: 'left',
    covers: ['t-summary'],
  },
  {
    tour: 'seccion-trafico',
    index: 14,
    id: 't-replay',
    target: 'replay',
    position: 'top',
    covers: ['t-replay', 't-replay-speed', 't-replay-start', 't-replay-pause', 't-replay-reset'],
  },
  {
    tour: 'seccion-trafico',
    index: 15,
    id: 't-context',
    target: 'context',
    position: 'top',
    covers: ['t-context'],
  },
  {
    tour: 'seccion-trafico',
    index: 16,
    id: 't-cierre',
    target: null,
    position: 'center',
    covers: [],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 1,
    id: 'r-topbar',
    target: 'topbar',
    position: 'bottom',
    covers: ['r-topbar'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 2,
    id: 'r-metrics',
    target: 'metrics-reglas',
    position: 'bottom',
    covers: ['r-metrics'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 3,
    id: 'r-header-actions',
    target: 'new-rule',
    position: 'bottom',
    covers: ['r-new-rule', 'r-save-rev'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 4,
    id: 'r-tabs',
    target: 'tabs',
    position: 'bottom',
    covers: ['r-tabs'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 5,
    id: 'r-query',
    target: 'rules-query',
    position: 'bottom',
    covers: ['r-query', 'r-kinds'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 6,
    id: 'r-selected',
    target: 'rules-selected',
    position: 'left',
    covers: ['r-selected'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 7,
    id: 'r-edit',
    target: 'rule-edit',
    position: 'left',
    covers: ['r-edit'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 8,
    id: 'r-toggle-delete',
    target: 'rule-toggle',
    position: 'left',
    covers: ['r-toggle', 'r-delete', 'd-delete'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 9,
    id: 'r-panel-rules',
    target: 'rules-panel',
    position: 'top',
    covers: ['r-panel-rules'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 10,
    id: 'r-validation',
    target: 'validation',
    position: 'left',
    covers: ['r-validation'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 11,
    id: 'r-revisions',
    target: 'revisions',
    position: 'left',
    covers: ['r-revisions'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 12,
    id: 'r-conflict',
    target: 'conflict',
    position: 'left',
    covers: ['r-conflict'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 13,
    id: 'e-open',
    target: 'dialog',
    position: 'left',
    covers: ['e-kind', 'e-id', 'e-action'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 14,
    id: 'e-scope',
    target: 'ed-scope',
    position: 'left',
    covers: ['e-scope', 'e-priority', 'e-enabled', 'e-reason'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 15,
    id: 'e-selectors',
    target: 'ed-dst',
    position: 'left',
    covers: ['e-dst', 'e-protocol', 'e-domain', 'e-ml', 'e-ack'],
  },
  {
    tour: 'seccion-reglas-borrador',
    index: 16,
    id: 'e-submit',
    target: 'ed-submit',
    position: 'left',
    covers: ['e-submit', 'd-save'],
  },
  {
    tour: 'seccion-reglas-simulacion',
    index: 1,
    id: 's-panel',
    target: 'sim-panel',
    position: 'bottom',
    covers: ['s-panel'],
  },
  {
    tour: 'seccion-reglas-simulacion',
    index: 2,
    id: 's-inputs',
    target: 'sim-source',
    position: 'bottom',
    covers: ['s-source', 's-base'],
  },
  {
    tour: 'seccion-reglas-simulacion',
    index: 3,
    id: 's-run',
    target: 'sim-run',
    position: 'bottom',
    covers: ['s-run'],
  },
  {
    tour: 'seccion-reglas-simulacion',
    index: 4,
    id: 's-impact',
    target: 'sim-impact',
    position: 'left',
    covers: ['s-impact'],
  },
  {
    tour: 'seccion-reglas-simulacion',
    index: 5,
    id: 's-plan',
    target: 'sim-plan',
    position: 'left',
    covers: ['s-plan'],
  },
  {
    tour: 'seccion-reglas-simulacion',
    index: 6,
    id: 's-plan-table',
    target: 'plan-table',
    position: 'top',
    covers: ['s-plan-table'],
  },
  {
    tour: 'seccion-reglas-aplicacion',
    index: 1,
    id: 'a-status',
    target: 'apply-status',
    position: 'bottom',
    covers: ['a-status'],
  },
  {
    tour: 'seccion-reglas-aplicacion',
    index: 2,
    id: 'a-status-btn',
    target: 'ap-status',
    position: 'bottom',
    covers: ['a-status-btn'],
  },
  {
    tour: 'seccion-reglas-aplicacion',
    index: 3,
    id: 'a-resolve',
    target: 'resolve',
    position: 'bottom',
    covers: ['a-resolve'],
  },
  {
    tour: 'seccion-reglas-aplicacion',
    index: 4,
    id: 'a-ops',
    target: 'apply-ops',
    position: 'top',
    covers: ['a-ops', 'a-rev'],
  },
  {
    tour: 'seccion-reglas-aplicacion',
    index: 5,
    id: 'a-preview',
    target: 'ap-preview',
    position: 'left',
    covers: ['a-preview'],
  },
  {
    tour: 'seccion-reglas-aplicacion',
    index: 6,
    id: 'a-confirm',
    target: 'net-confirm',
    position: 'left',
    covers: ['a-confirm'],
  },
  {
    tour: 'seccion-reglas-aplicacion',
    index: 7,
    id: 'a-ack',
    target: 'ack-rm',
    position: 'left',
    covers: ['a-ack'],
  },
  {
    tour: 'seccion-reglas-aplicacion',
    index: 8,
    id: 'a-rollback',
    target: 'ap-rollback',
    position: 'left',
    covers: ['a-rollback'],
  },
  {
    tour: 'seccion-reglas-aplicacion',
    index: 9,
    id: 'a-cleanup',
    target: 'ap-cleanup',
    position: 'left',
    covers: ['a-cleanup'],
  },
  {
    tour: 'seccion-reglas-aplicacion',
    index: 10,
    id: 'a-rebind',
    target: 'ap-rebind',
    position: 'left',
    covers: ['a-rebind'],
  },
  {
    tour: 'seccion-reglas-aplicacion',
    index: 11,
    id: 'a-verify',
    target: 'verify',
    position: 'left',
    covers: ['a-verify', 'a-verify-btn'],
  },
  {
    tour: 'seccion-reglas-aplicacion',
    index: 12,
    id: 'a-evidence',
    target: 'evidence-json',
    position: 'left',
    covers: ['a-evidence'],
  },
  {
    tour: 'seccion-reglas-aplicacion',
    index: 13,
    id: 'a-lastop',
    target: 'last-op',
    position: 'left',
    covers: ['a-lastop'],
  },
  {
    tour: 'seccion-reglas-historial',
    index: 1,
    id: 'h-panel',
    target: 'history',
    position: 'bottom',
    covers: ['h-panel'],
  },
  {
    tour: 'seccion-reglas-historial',
    index: 2,
    id: 'h-compare',
    target: 'compare-old',
    position: 'bottom',
    covers: ['h-old', 'h-new'],
  },
  {
    tour: 'seccion-reglas-historial',
    index: 3,
    id: 'h-restore',
    target: 'restore-rev',
    position: 'bottom',
    covers: ['h-restore-rev', 'h-restore-open', 'd-restore'],
  },
  {
    tour: 'seccion-reglas-historial',
    index: 4,
    id: 'h-ops',
    target: 'history-ops',
    position: 'top',
    covers: ['h-ops'],
  },
  {
    tour: 'seccion-reglas-historial',
    index: 5,
    id: 'h-recoveries',
    target: 'recoveries',
    position: 'left',
    covers: ['h-recoveries'],
  },
  {
    tour: 'flujo-investigar-trafico',
    index: 1,
    id: 'fi-fuente',
    target: 'source-select',
    position: 'left',
    covers: [],
  },
  {
    tour: 'flujo-investigar-trafico',
    index: 2,
    id: 'fi-filtra',
    target: 'filters',
    position: 'bottom',
    covers: [],
  },
  {
    tour: 'flujo-investigar-trafico',
    index: 3,
    id: 'fi-inspecciona',
    target: 'inspect',
    position: 'top',
    covers: [],
  },
  {
    tour: 'flujo-investigar-trafico',
    index: 4,
    id: 'fi-razona',
    target: 'detail',
    position: 'left',
    covers: [],
  },
  {
    tour: 'flujo-investigar-trafico',
    index: 5,
    id: 'fi-replay',
    target: 'replay',
    position: 'top',
    covers: [],
  },
  {
    tour: 'flujo-investigar-trafico',
    index: 6,
    id: 'fi-siguiente',
    target: null,
    position: 'center',
    covers: [],
  },
  {
    tour: 'flujo-crear-regla',
    index: 1,
    id: 'fc-abrir',
    target: 'new-rule',
    position: 'bottom',
    covers: [],
  },
  {
    tour: 'flujo-crear-regla',
    index: 2,
    id: 'fc-nueva',
    target: 'new-rule',
    position: 'bottom',
    covers: [],
  },
  {
    tour: 'flujo-crear-regla',
    index: 3,
    id: 'fc-tipo',
    target: 'ed-kind',
    position: 'left',
    covers: [],
  },
  {
    tour: 'flujo-crear-regla',
    index: 4,
    id: 'fc-selectores',
    target: 'ed-dst',
    position: 'left',
    covers: [],
  },
  {
    tour: 'flujo-crear-regla',
    index: 5,
    id: 'fc-guardar-borrador',
    target: 'ed-submit',
    position: 'left',
    covers: [],
  },
  {
    tour: 'flujo-crear-regla',
    index: 6,
    id: 'fc-revision',
    target: 'save-rev',
    position: 'bottom',
    covers: [],
  },
  {
    tour: 'flujo-crear-regla',
    index: 7,
    id: 'fc-fin',
    target: null,
    position: 'center',
    covers: [],
  },
  {
    tour: 'flujo-simular',
    index: 1,
    id: 'fs-panel',
    target: 'sim-panel',
    position: 'bottom',
    covers: [],
  },
  {
    tour: 'flujo-simular',
    index: 2,
    id: 'fs-fuente',
    target: 'sim-source',
    position: 'bottom',
    covers: [],
  },
  {
    tour: 'flujo-simular',
    index: 3,
    id: 'fs-ejecuta',
    target: 'sim-run',
    position: 'bottom',
    covers: [],
  },
  {
    tour: 'flujo-simular',
    index: 4,
    id: 'fs-lee',
    target: 'sim-impact',
    position: 'left',
    covers: [],
  },
  {
    tour: 'flujo-simular',
    index: 5,
    id: 'fs-plan',
    target: 'sim-plan',
    position: 'left',
    covers: [],
  },
  {
    tour: 'flujo-aplicar-revertir',
    index: 1,
    id: 'fa-prepara',
    target: 'ap-status',
    position: 'bottom',
    covers: [],
  },
  {
    tour: 'flujo-aplicar-revertir',
    index: 2,
    id: 'fa-previsualiza',
    target: 'ap-preview',
    position: 'left',
    covers: [],
  },
  {
    tour: 'flujo-aplicar-revertir',
    index: 3,
    id: 'fa-confirma',
    target: 'net-confirm',
    position: 'left',
    covers: [],
  },
  {
    tour: 'flujo-aplicar-revertir',
    index: 4,
    id: 'fa-verifica',
    target: 'verify-run',
    position: 'left',
    covers: [],
  },
  {
    tour: 'flujo-aplicar-revertir',
    index: 5,
    id: 'fa-revierte',
    target: 'ap-rollback',
    position: 'left',
    covers: [],
  },
  {
    tour: 'flujo-aplicar-revertir',
    index: 6,
    id: 'fa-historial',
    target: 'history-ops',
    position: 'top',
    covers: [],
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
 * Los anclajes del baseline que aún faltan, con el motivo concreto. `anchorsToAdd` de cada paso
 * apunta aquí: quien abra el ticket sabe qué elemento anclar y por qué no se puede fingir antes.
 *
 * Ninguno bloquea un paso publicado: los campos del editor y de los diálogos de borrado y guardado
 * existen en el DOM, y los pasos que los explican resaltan el anclaje contenedor que T08 sí publicó
 * (`rule-editor`, `rule-editor-kind`, `-scope`, `-selectors`, `-submit`, `rules-delete-trigger`,
 * `rules-save-dialog`…). Se listan para que un anclaje por campo pueda añadirse sin inventario
 * nuevo y sin duplicar el objetivo del paso. El único paso que sigue esperando es el del conflicto
 * 409, y espera a su estado, no a un anclaje que pueda publicarse hoy.
 */
export const PENDING_ANCHORS: readonly PendingAnchor[] = [
  {
    anchor: 'source-use-model',
    owner: 'T06',
    reason:
      'El conmutador manual de evidencia ML ya no existe: la probabilidad la publica siempre el servidor con su bundle fijo.',
  },
  {
    anchor: 'rules-conflict',
    owner: 'T08',
    reason:
      'El diálogo de conflicto solo existe tras un 409 real; el paso espera a que el operador lo tenga delante.',
  },
  {
    anchor: 'rules-delete-trigger',
    owner: 'T08',
    reason: 'El botón «Eliminar» de la regla seleccionada no está anclado.',
  },
  { anchor: 'rule-editor-id', owner: 'T08', reason: 'Campo del editor abierto: sin anclaje.' },
  { anchor: 'rule-editor-action', owner: 'T08', reason: 'Campo del editor abierto: sin anclaje.' },
  {
    anchor: 'rule-editor-priority',
    owner: 'T08',
    reason: 'Campo del editor abierto: sin anclaje.',
  },
  { anchor: 'rule-editor-enabled', owner: 'T08', reason: 'Campo del editor abierto: sin anclaje.' },
  { anchor: 'rule-editor-reason', owner: 'T08', reason: 'Campo del editor abierto: sin anclaje.' },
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
];

/** Cifras del baseline, verificadas sobre `tour_content.py` (10 / 88 / 87 / 92). */
export const RECONCILIATION = {
  tours: 10,
  steps: 88,
  features: 87,
  targets: 92,
} as const;
