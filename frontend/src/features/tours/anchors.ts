/**
 * Inventario de anclajes semánticos del shell.
 *
 * Cada tutorial apunta a un **identificador estable** (`data-tour-id`) que existe en el DOM real
 * de la consola. Nada de selectores de framework, rutas posicionales ni clases generadas: el
 * atributo es parte del contrato del shell y `anchors.test.tsx` falla si uno desaparece.
 *
 * `state` describe cuándo existe el elemento, y el registro lo usa para validar la honestidad del
 * contenido: un objetivo `conditional` obliga al paso a declarar `reach: 'conditional'` (tarjeta
 * centrada si no está), y un objetivo `always` obliga a `required` (objetivo ausente = error
 * explícito, nunca un paso omitido en silencio).
 *
 * Aquí solo se declaran anclajes de elementos que **ya existen** en el shell T04. Los que exigen
 * una funcionalidad que aún no está migrada (editor de regla abierto, operación de red pendiente,
 * diálogos) no se inventan: se incorporan con su ticket.
 */

import type { TourView } from './types';

/** Elemento del shell que un tutorial puede resaltar. */
export interface TourAnchor {
  /** Valor exacto de `data-tour-id`. */
  readonly id: string;
  /** Qué elemento es, en palabras: lo lee quien escribe contenido, no el motor. */
  readonly element: string;
  /** Vista en la que está; `any` para el marco común (barra lateral, cabecera). */
  readonly view: TourView | 'any';
  /** `conditional` cuando el elemento solo existe en algunos estados de datos. */
  readonly state: 'always' | 'conditional';
  /** Cuándo existe, para los condicionales. */
  readonly when?: string;
  /**
   * Por qué se publica un anclaje que ningún paso resalta todavía. Un anclaje sin paso y sin esta
   * justificación es un huérfano (`scripts/tour_matrix.py` falla): o se usa o se explica.
   */
  readonly reserved?: string;
}

/**
 * Los anclajes del shell, en el orden en que se recorren de arriba abajo. La lista es la
 * **fuente de verdad** del registro: un paso que apunte a un id que no está aquí se rechaza al
 * cargar el contenido.
 */
export const TOUR_ANCHORS: readonly TourAnchor[] = [
  // --- marco común ---------------------------------------------------------------------------
  {
    id: 'sidebar-brand',
    element: 'Marca de la consola AIGate y rótulo NETWORK SECURITY',
    view: 'any',
    state: 'always',
  },
  {
    id: 'sidebar-nav',
    element: 'Menú lateral con los dos enlaces de vista',
    view: 'any',
    state: 'always',
  },
  {
    id: 'sidebar-status',
    element: 'Pie del menú: nodo del helper y nodo de plataforma',
    view: 'any',
    state: 'always',
  },
  {
    id: 'topbar-chips',
    element: 'Chips de estado de la cabecera de Tráfico',
    view: 'trafico',
    state: 'always',
  },
  {
    id: 'rules-chips',
    element: 'Chips BORRADOR/HEAD/EFECTIVA de la cabecera de Reglas',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'page-hero',
    element: 'Cabecera de la vista (rótulo, título, subtítulo y acciones)',
    view: 'any',
    state: 'always',
  },
  {
    id: 'tour-help',
    element: 'Botón «?» de ayuda contextual (centro de ayuda)',
    view: 'any',
    state: 'always',
  },
  // --- Tráfico -------------------------------------------------------------------------------
  {
    id: 'metrics-strip',
    element: 'Tira de tres tarjetas con los totales de Tráfico',
    view: 'trafico',
    state: 'conditional',
    when: 'hay resultado de MONITOR para la fuente elegida',
  },
  {
    id: 'source-panel',
    element: 'Panel «Fuente y modo»: fuente, revisión, subida',
    view: 'trafico',
    state: 'always',
  },
  {
    id: 'source-use-model',
    element: 'Interruptor «Evidencia ML (modelo de clasificación)» del panel de fuente',
    view: 'trafico',
    state: 'always',
  },
  {
    id: 'summary-panel',
    element: 'Panel «Resumen de decisiones»',
    view: 'trafico',
    state: 'conditional',
    when: 'hay resultado de MONITOR',
  },
  {
    id: 'events-panel',
    element: 'Panel «Conexiones analizadas» (contenedor de la tabla)',
    view: 'trafico',
    state: 'always',
    reserved:
      'Contenedor de la tabla y su inspector: el tutorial resalta cada mitad por separado ' +
      '(`events-table`, `events-inspector`) para no tapar la otra con la tarjeta. El anclaje se ' +
      'conserva porque `tests/anchors.test.tsx` verifica que el panel existe en la vista.',
  },
  {
    id: 'events-filters',
    element: 'Filtros por faceta de la tabla de eventos',
    view: 'trafico',
    state: 'conditional',
    when: 'la fuente tiene eventos',
  },
  {
    id: 'events-time-filter',
    element: 'Control de intervalo temporal (segundos desde el primer flujo)',
    view: 'trafico',
    state: 'conditional',
    when: 'la fuente elegida tiene más de un instante observado',
  },
  {
    id: 'events-table',
    element: 'Tabla de 12 columnas de eventos y decisiones',
    view: 'trafico',
    state: 'conditional',
    when: 'la fuente tiene eventos y ninguno queda fuera por los filtros',
  },
  {
    id: 'events-inspector',
    element: 'Selector «Inspeccionar evento» bajo la tabla',
    view: 'trafico',
    state: 'conditional',
    when: 'hay filas que inspeccionar',
  },
  {
    id: 'events-pagination',
    element: 'Paginador de la tabla de eventos',
    view: 'trafico',
    state: 'conditional',
    when: 'los eventos filtrados ocupan más de una página',
  },
  {
    id: 'detail-panel',
    element: 'Panel «Detalle del evento» con traza de evaluación',
    view: 'trafico',
    state: 'conditional',
    when: 'hay un evento seleccionado en el inspector',
  },
  {
    id: 'replay-panel',
    element: 'Panel «Replay histórico»',
    view: 'trafico',
    state: 'conditional',
    when: 'hay eventos reproducibles',
  },
  {
    id: 'replay-controls',
    element: 'Controles del replay: iniciar, pausar, reiniciar y velocidad',
    view: 'trafico',
    state: 'conditional',
    when: 'hay eventos reproducibles',
    reserved:
      'Un único paso (`t-replay`) explica el panel entero con sus controles; el anclaje de detalle ' +
      'queda para un paso específico de replay sin duplicar hoy el objetivo.',
  },
  {
    id: 'execution-panel',
    element: 'Desplegable «Contexto de ejecución»',
    view: 'trafico',
    state: 'always',
  },
  // --- Reglas · borrador ---------------------------------------------------------------------
  {
    id: 'rules-tabs',
    element: 'Pestañas de Reglas: borrador, simulación, aplicación e historial',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'rules-filters',
    element: 'Buscador y filtro por tipo del listado de reglas',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'rules-table',
    element: 'Tabla de reglas del borrador',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'rule-editor-trigger',
    element: 'Botón «Nueva regla» del hero',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'save-revision-trigger',
    element: 'Botón «Guardar revisión» del hero',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'revisions-panel',
    element: 'Panel «Revisiones»: guardada, borrador y efectiva',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'validation-panel',
    element: 'Panel «Validación»: errores por campo y solapamientos',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'rules-metrics',
    element: 'Tira de tres tarjetas: reglas del borrador, revisión guardada y revisión efectiva',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'rules-selection',
    element: 'Selector «Regla seleccionada» del borrador',
    view: 'reglas',
    state: 'conditional',
    when: 'el borrador tiene al menos una regla',
  },
  {
    id: 'rules-edit-trigger',
    element: 'Botón «Editar» de la regla seleccionada',
    view: 'reglas',
    state: 'conditional',
    when: 'hay una regla seleccionada en el borrador',
  },
  {
    id: 'rules-toggle-trigger',
    element: 'Botón «Habilitar»/«Deshabilitar» de la regla seleccionada',
    view: 'reglas',
    state: 'conditional',
    when: 'hay una regla seleccionada en el borrador',
  },
  {
    id: 'rule-editor',
    element: 'Diálogo «Regla del borrador» con el formulario completo',
    view: 'reglas',
    state: 'conditional',
    when: 'el editor de regla está abierto',
  },
  {
    id: 'rule-editor-kind',
    element: 'Campo «Tipo» del editor, sobre la caja del formulario',
    view: 'reglas',
    state: 'conditional',
    when: 'el editor de regla está abierto',
  },
  {
    id: 'rule-editor-scope',
    element: 'Columna «Ámbito» del editor, con prioridad y estado de la regla',
    view: 'reglas',
    state: 'conditional',
    when: 'el editor de regla está abierto',
  },
  {
    id: 'rule-editor-selectors',
    element: 'Rótulo «Selectores» y los siete selectores del editor',
    view: 'reglas',
    state: 'conditional',
    when: 'el editor de regla está abierto',
  },
  {
    id: 'rule-editor-submit',
    element: 'Botón primario del editor: añadir o guardar en el borrador',
    view: 'reglas',
    state: 'conditional',
    when: 'el editor de regla está abierto',
  },
  // --- Reglas · simulación, aplicación e historial -------------------------------------------
  {
    id: 'simulation-panel',
    element: 'Panel «Simulación del borrador»',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'sim-upload',
    element: 'Zona de carga de eventos de la simulación',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'sim-impact-panel',
    element: 'Área del impacto del borrador (totales, cambios y ejemplos)',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'sim-plan-panel',
    element: 'Área del plan de enforcement: instalables, excluidas y su motivo',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'sim-plan-table',
    element: 'Área de la tabla selector → decisión → mecanismo → limitación',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'apply-panel',
    element: 'Panel «Aplicación al namespace»',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'apply-status-panel',
    element: 'Panel «Helper y namespace»: último estado consultado y sus comprobaciones previas',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'apply-status-button',
    element: 'Botón «Consultar estado del helper» (lectura privilegiada explícita)',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'apply-pending-ops',
    element: 'Bloque «Operaciones pendientes» con la acción Resolver de cada una',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'apply-confirm',
    element: 'Botón «Confirmar operación de red» sobre la confirmación preparada',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'apply-ack-remove',
    element: 'Casilla de reconocimiento de que la revisión retira todas las reglas',
    view: 'reglas',
    state: 'conditional',
    when: 'hay una confirmación preparada que retira todas las reglas',
  },
  {
    id: 'apply-rebind',
    element: 'Botón «Vincular namespace recreado»',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'apply-last-op',
    element:
      'Panel «Resultado de la última operación» con su petición y su respuesta (o su ausencia declarada)',
    view: 'reglas',
    // Siempre presente: con una operación enseña su respuesta y sin ella declara que no hay ninguna.
    state: 'always',
  },
  {
    id: 'apply-verify-panel',
    element: 'Panel «Verificación de conectividad» con el veredicto, su evidencia y su vigencia',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'apply-verify-button',
    element: 'Botón «Verificar conectividad» (sondas fijas del laboratorio)',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'apply-verify-evidence',
    element:
      'Desplegable «Evidencia completa (JSON)» de la verificación seleccionada (o su ausencia declarada)',
    view: 'reglas',
    // Siempre presente: con evidencia enseña el JSON y sin ella declara que no hay ninguna.
    state: 'always',
  },
  {
    id: 'history-compare-from',
    element: 'Selector «Comparar desde» del historial',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'history-compare-to',
    element: 'Selector «Comparar hasta» del historial',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'history-restore',
    element: 'Selector «Restaurar reglas de» del historial',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'history-restore-open',
    element: 'Botón «Restaurar como revisión nueva»',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'history-restore-confirm',
    element: 'Botón de confirmación del diálogo de restauración',
    view: 'reglas',
    state: 'conditional',
    when: 'el diálogo de restauración está abierto',
  },
  {
    id: 'history-ops-panel',
    element: 'Panel «Historial de operaciones de red»',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'history-recoveries',
    element: 'Panel «Recuperaciones y errores» del journal',
    view: 'reglas',
    state: 'always',
  },
  {
    id: 'history-table',
    element: 'Tabla del historial de revisiones',
    view: 'reglas',
    state: 'conditional',
    when: 'hay al menos una revisión guardada',
  },
];

const BY_ID = new Map(TOUR_ANCHORS.map((anchor) => [anchor.id, anchor]));

/** El anclaje, o `undefined` si ningún elemento del shell lo declara. */
export function findAnchor(id: string): TourAnchor | undefined {
  return BY_ID.get(id);
}

/** Identificadores publicados, para la validación del registro y para las pruebas. */
export const TOUR_ANCHOR_IDS: ReadonlySet<string> = new Set(BY_ID.keys());

/**
 * Condición que el shell declara para un anclaje condicional («hay un evento seleccionado en el
 * inspector»). El motor la usa para nombrar lo que falta cuando un paso `conditional` no llega a
 * su objetivo: un error que dice «no encuentro el elemento» a secas no le sirve al operador.
 */
export function conditionFor(id: string): string | undefined {
  const anchor = BY_ID.get(id);
  if (anchor === undefined || anchor.state !== 'conditional') return undefined;
  return anchor.when;
}
