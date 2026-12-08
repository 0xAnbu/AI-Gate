/**
 * Contrato de los tutoriales.
 *
 * El contenido es **declarativo y estático**: viene del JSON versionado en
 * `content/tours.json`, no del backend. Los objetivos son identificadores
 * propios (`data-tour-id`), nunca clases CSS generadas ni estructura de
 * librería: si un componente se reescribe, el tutorial sigue encontrándolo.
 */

export type TourLevel = 1 | 2 | 3;

export interface TourStep {
  id: string;
  title: string;
  /** Markup estático validado al cargar el contenido (subconjunto seguro de HTML). */
  body: string;
  note?: string | null;
  /** Identificador de objetivo (`data-tour-id`), si el paso señala un elemento. */
  target?: string | null;
  /** Acción segura sugerida, si el paso invita a tocar algo. */
  click?: string | null;
}

export interface Tour {
  id: string;
  level: TourLevel;
  title: string;
  section: string;
  summary: string;
  /** Vista en la que ocurre, o `null` si es transversal. */
  view?: string | null;
  steps: TourStep[];
}

export interface InventoryItem {
  id: string;
  section: string;
  control: string;
  element: string;
}

export interface TourContent {
  contentFormat: number;
  storageKey: string;
  defaultView: string;
  introTour: string;
  views: Record<string, string>;
  realActionNotice: string;
  inventory: InventoryItem[];
  /** Objetivos declarados: identificador → selectores heredados del contenido original. */
  targets: Record<string, string[]>;
  tours: Tour[];
}

/** Estado del motor: qué tutorial está abierto y por qué paso. */
export interface TourState {
  tourId: string | null;
  stepIndex: number;
}

export interface TourProgress {
  version: 1;
  completed: string[];
  lastTour: string | null;
  lastStep: number;
}
