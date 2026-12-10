/**
 * Contrato declarativo de los tutoriales.
 *
 * El contenido es **datos** (`content.ts`): un catálogo de recorridos con pasos tipados. El motor
 * (`registry.ts`, `machine.ts`, `placement.ts`, `TourProvider.tsx`) no conoce ningún texto ni
 * ninguna pantalla concreta; solo consume este contrato. Añadir un tutorial no toca el motor y
 * tocar el motor no cambia ningún texto.
 *
 * Nada de aquí puede ejecutar una mutación: un paso declara a qué elemento apunta y cómo se
 * coloca la tarjeta. El motor, como mucho, navega a una vista, selecciona una pestaña y mueve el
 * foco. Crear, aplicar, revertir o guardar reglas no es una acción representable.
 */

import type { RulesTab } from '../../app/navigation';

/** Vistas del baseline (`app.py`: `trafico`, `reglas`). Son las únicas rutas de primer nivel. */
export const TOUR_VIEWS = ['trafico', 'reglas'] as const;

export type TourView = (typeof TOUR_VIEWS)[number];

/**
 * Lado preferido de la tarjeta respecto al objetivo (`tour_content._step(position=…)`).
 *
 * `auto` deja que el motor elija por espacio disponible; `center` es la tarjeta centrada de los
 * pasos sin objetivo (la intro del baseline) y el último recurso cuando no hay hueco.
 */
export const TOUR_POSITIONS = ['auto', 'top', 'bottom', 'left', 'right', 'center'] as const;

export type TourPosition = (typeof TOUR_POSITIONS)[number];

/**
 * Estados del recorrido. `running` es el único que pinta interfaz; `paused` es lo que queda tras
 * cerrar con ✕ o `Esc` y desde donde se reanuda.
 */
export const TOUR_STATUSES = ['not-started', 'running', 'paused', 'finished'] as const;

export type TourStatus = (typeof TOUR_STATUSES)[number];

/**
 * Cómo se resuelve el objetivo de un paso.
 *
 * - `required`: el objetivo tiene que existir en este estado. Si no aparece dentro del plazo, el
 *   paso entra en **error explícito**; no se omite en silencio (regla del ticket T05).
 * - `conditional`: el objetivo solo existe en algunos estados (una fila seleccionada, más de una
 *   página, un resultado de simulación). Si no está, la tarjeta se muestra centrada y lo dice.
 */
export const TOUR_REACHES = ['required', 'conditional'] as const;

export type TourStepReach = (typeof TOUR_REACHES)[number];

/**
 * Acciones que un paso puede pedir para **alcanzar su objetivo**. Todas son de lectura o de
 * estado de vista: no escriben nada, no llaman a la red y no tocan el laboratorio.
 *
 * - `select-first-event`: elige el primer evento del inspector de «Conexiones analizadas». Es
 *   estado local de la vista (el detalle se pinta con el evento elegido); no hay petición ni
 *   mutación. Es lo que permite que un paso anclado al detalle llegue a su objetivo en vez de
 *   quedarse esperando a que el operador acierte.
 * - `open-rule-editor`: pide a la vista de Reglas que abra su diálogo de alta (estado de vista; el
 *   alta solo ocurre si el operador pulsa «Añadir»).
 * - `select-wide-source`: elige en Tráfico la fuente de demostración con más de una página, que es
 *   la única condición que hace existir el paginador. Es la fuente activa de la vista (`?fuente=`),
 *   no una escritura: el servidor valida el id contra `GET /sources` como cualquier otra selección.
 *
 * El estado de cada acción lo ejecuta el motor (`TourProvider`) **solo** cuando el objetivo de un
 * paso `conditional` no aparece, y como mucho una vez por paso: el tutorial no pulsa botones.
 */
export const SAFE_STEP_ACTIONS = [
  'select-first-event',
  'open-rule-editor',
  'select-wide-source',
] as const;

export type SafeStepAction = (typeof SAFE_STEP_ACTIONS)[number];

/**
 * Mutaciones privilegiadas del sistema, nombradas para poder **rechazarlas** al cargar.
 *
 * La lista es explícita y cerrada: un paso que declare una de estas acciones se rechaza en el
 * registro, antes de que exista ninguna interfaz. Así el rechazo no depende de que el motor se
 * acuerde de no ejecutarla.
 */
export const PRIVILEGED_ACTIONS = [
  'create-rule',
  'update-rule',
  'delete-rule',
  'toggle-rule',
  'save-revision',
  'restore-revision',
  'apply-revision',
  'refresh-helper',
  'run-simulation',
  'upload-source',
  'execute-command',
] as const;

export type PrivilegedAction = (typeof PRIVILEGED_ACTIONS)[number];

/** Un paso del recorrido. Todos los campos salvo los marcados son obligatorios. */
export interface TourStep {
  /** Identificador estable y único en **todo** el catálogo: es la clave del progreso guardado. */
  readonly id: string;
  /** Título de la tarjeta. */
  readonly title: string;
  /** Cuerpo de la tarjeta: texto plano. Se pinta como texto, nunca como HTML. */
  readonly body: string;
  /** Aviso corto bajo el cuerpo (consecuencia, advertencia). */
  readonly note?: string;
  /** Sección a la que pertenece el paso; agrupa «Saltar sección» y la cabecera de la tarjeta. */
  readonly section: string;
  /** Vista que el paso necesita. El motor navega antes de medir. */
  readonly view: TourView;
  /** Pestaña de Reglas que el paso necesita; solo válida con `view: 'reglas'`. */
  readonly tab?: RulesTab;
  /**
   * Identificador semántico del objetivo (`data-tour-id`). `null` solo para el paso de intro,
   * que además tiene que ser el primero del recorrido y declarar `intro: true`.
   */
  readonly target: string | null;
  /** Por defecto `required`. */
  readonly reach?: TourStepReach;
  /** Marca el paso de intro sin objetivo (`fallback` centrado del baseline). */
  readonly intro?: boolean;
  /** Por defecto `auto`. */
  readonly position?: TourPosition;
  /** Pista «puedes probarlo aquí»: el objetivo sigue siendo usable mientras se resalta. */
  readonly interactive?: boolean;
  /**
   * Acciones de revelado que el motor ejecuta si el objetivo no aparece; se validan contra
   * `SAFE_STEP_ACTIONS` al cargar el catálogo. `open-rule-editor` abre el diálogo del editor (estado
   * de vista: no escribe nada), que es lo que hace existir los anclajes de sus campos.
   */
  readonly act?: readonly string[];
  /** Funcionalidades del inventario que explica el paso (`_step(covers=…)`). */
  readonly covers?: readonly string[];
}

/** Un recorrido. */
export interface Tour {
  /** Identificador estable y único. */
  readonly id: string;
  /** 1 = general (cruza vistas), 2 = de sección (declara `view`), 3 = de flujo de trabajo. */
  readonly level: 1 | 2 | 3;
  readonly title: string;
  /** Sección del recorrido (`tour_content.TOURS[...]["section"]`). */
  readonly section: string;
  readonly summary: string;
  /** Vista del recorrido; obligatoria en los de nivel 2. */
  readonly view?: TourView;
  /**
   * Se ofrece solo al entrar por primera vez en su vista (centro de ayuda / primer acceso).
   *
   * Declaración del baseline (`tour_runtime.js:376-405`), validada por el registro: `offered` solo
   * puede marcarse en recorridos de nivel 1 o 2. Su consumo —la tarjeta de ofrecimiento— es de
   * `T12` (tutoriales completos): añade una superficie fija nueva que el criterio visual congelado
   * de T04 rechaza hoy, así que no puede entrar sin extender ese criterio con autorización.
   */
  readonly offered?: boolean;
  readonly steps: readonly TourStep[];
}

/**
 * Funcionalidad del inventario (`tour_content.INVENTORY`): lo que la consola sabe hacer y qué
 * paso lo explica. El registro falla si alguna se queda sin cubrir.
 */
export interface TourFeature {
  readonly id: string;
  readonly label: string;
  readonly view: TourView;
}

/** El catálogo completo: lo que el motor publica, valida y consume. */
export interface TourCatalog {
  /** Versión del **contenido**; el progreso guardado se invalida si cambia. */
  readonly version: number;
  readonly features: readonly TourFeature[];
  readonly tours: readonly Tour[];
}

/** Recorrido indexado listo para el motor. */
export interface TourRegistry {
  readonly version: number;
  readonly features: ReadonlyMap<string, TourFeature>;
  readonly tours: ReadonlyMap<string, Tour>;
  /** Objetivo → recorridos que lo usan; documenta el contrato con el DOM. */
  readonly targetUsage: ReadonlyMap<string, readonly string[]>;
}
