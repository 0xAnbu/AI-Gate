import type { Decision, MlProbability } from '../api/decisions';
import type { Facets } from '../api/traffic';
import type { ExecutionState } from '../api/system';
import type { BadgeTone } from '../components/ui/Badge/Badge';

/** Tamaño de página del baseline (`traffic.PAGE_SIZE`). */
export const PAGE_SIZE = 25;

/**
 * Paso del control de intervalo temporal, en segundos.
 *
 * El baseline usa un `st.slider` **flotante** sobre `[0, duración real]` (su paso por defecto es
 * 0.01), no un control de segundos enteros: con paso 1 una fuente de menos de un segundo no se
 * puede recortar y los dos extremos colapsan en el mismo valor.
 */
export const TIME_STEP = 0.01;

/** Velocidades del replay, en el orden del prototipo (`traffic.SPEEDS`). */
export const SPEEDS: Readonly<Record<string, number>> = {
  '1×': 1,
  '5×': 5,
  '20×': 20,
  '100×': 100,
};
export const DEFAULT_SPEED = '5×';

/** Multiplicador de una etiqueta de velocidad; una etiqueta desconocida no acelera nada. */
export function speedOf(label: string): number {
  return SPEEDS[label] ?? 5;
}

/** Qué significa cada estado del contexto de ejecución (`traffic.EXECUTION_MEANING`). */
export const EXECUTION_MEANING: Readonly<Record<ExecutionState, string>> = {
  VERIFIED: 'pertenencia al cgroup y al namespace comprobada en el instante indicado',
  NOT_RUNNING: 'la ejecución terminó o no existe',
  MISMATCH: 'la pertenencia observada no es la registrada',
  UNAVAILABLE: 'no se pudo leer la evidencia',
  STALE: 'comprobación anterior: su vigencia no puede garantizarse ahora',
  UNSUPPORTED: 'este entorno no ofrece cgroups v2 con gestor de usuario',
};

/** Las 12 columnas de la tabla de eventos, en el orden del baseline (`traffic.COLUMNS`). */
export const COLUMNS = [
  'Momento (UTC)',
  'Origen',
  'Destino',
  'Proto',
  'Decisión',
  'Regla',
  'Agente / ámbito',
  'Nombre observado',
  'Categoría',
  'Prob. IA (ML)',
  'Dirección',
  'Revisión',
] as const;

/** Dimensiones por las que se filtra, en el orden en que se pintan (`services.FILTER_KEYS`). */
export const FILTER_KEYS = [
  'scope',
  'category',
  'action',
  'rule',
  'protocol',
  'direction',
] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

export const FILTER_LABELS: Readonly<Record<FilterKey, string>> = {
  scope: 'Agente / ámbito',
  category: 'Categoría',
  action: 'Decisión',
  rule: 'Regla',
  protocol: 'Protocolo',
  direction: 'Dirección',
};

export type FacetSelection = Readonly<Record<FilterKey, readonly string[]>>;

export const NO_FILTERS: FacetSelection = {
  scope: [],
  category: [],
  action: [],
  rule: [],
  protocol: [],
  direction: [],
};

/**
 * Valor filtrable de una decisión (`services.facets`).
 *
 * La evidencia ausente es un valor explícito («sin agente», «sin evidencia», «por defecto»): un
 * hueco del dato no se confunde con «no hay filtro».
 */
export function facetValues(decision: Decision): Readonly<Record<FilterKey, string>> {
  return {
    scope: `${decision.scope.agent ?? 'sin agente'} (${decision.scope.provenance})`,
    category: decision.observed.category ?? 'sin evidencia',
    action: decision.action,
    rule: decision.ruleId ?? 'por defecto',
    protocol: decision.flow.proto ?? 'sin dato',
    direction: decision.flow.direction ?? 'sin dato',
  };
}

/** Opciones de cada faceta tal como las publicó el motor (`services.facet_options`). */
export type FacetOptions = Readonly<Record<FilterKey, readonly string[]>>;

/**
 * Opciones de faceta servidas, en el orden de `FILTER_KEYS`.
 *
 * El conjunto de valores lo calcula el servidor sobre el conjunto completo de decisiones y viaja
 * en la respuesta de MONITOR: aquí solo se reordena a la lista de dimensiones que pinta la tabla.
 * Una dimensión que el motor no publicó queda vacía (ningún valor que ofrecer), no se adivina.
 */
export function facetOptions(served: Facets): FacetOptions {
  return {
    scope: served.scope ?? [],
    category: served.category ?? [],
    action: served.action ?? [],
    rule: served.rule ?? [],
    protocol: served.protocol ?? [],
    direction: served.direction ?? [],
  };
}

/**
 * Filtra por faceta (Y entre dimensiones, O dentro de una) y por intervalo de tiempo.
 *
 * Con intervalo, los eventos sin instante quedan fuera: no se les inventa un momento
 * (`services.filter_decisions`).
 */
export function filterDecisions(
  decisions: readonly Decision[],
  selected: FacetSelection,
  timeRange: readonly [number, number] | null = null,
): Decision[] {
  return decisions.filter((decision) => {
    const values = facetValues(decision);
    for (const key of FILTER_KEYS) {
      const chosen = selected[key];
      if (chosen.length > 0 && !chosen.includes(values[key])) return false;
    }
    if (timeRange !== null) {
      const ts = decision.ts;
      if (ts === null || ts < timeRange[0] || ts > timeRange[1]) return false;
    }
    return true;
  });
}

/**
 * Descarta los valores que la fuente ya no ofrece (`traffic._filters`: «descarta valores que esta
 * fuente no tiene»).
 *
 * Los filtros son estado del operador y sobreviven a un cambio de fuente; un valor que la fuente
 * nueva no publica dejaría la tabla vacía por un motivo que ya no existe. Se descarta **solo** lo
 * que falta, y se devuelve el mismo objeto cuando no hay nada que descartar para no repintar.
 */
export function pruneSelection(selected: FacetSelection, options: FacetOptions): FacetSelection {
  let changed = false;
  const next: Record<FilterKey, readonly string[]> = { ...NO_FILTERS, ...selected };
  for (const key of FILTER_KEYS) {
    const kept = selected[key].filter((value) => options[key].includes(value));
    if (kept.length === selected[key].length) continue;
    next[key] = kept;
    changed = true;
  }
  return changed ? next : selected;
}

/** Páginas que ocupan los eventos filtrados (`max(1, ceil(total / PAGE_SIZE))` del baseline). */
export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

/** Página pedida, recortada al rango real (`page = min(max(page, 1), pages)` del baseline). */
export function clampPage(page: number, pages: number): number {
  return Math.min(Math.max(page, 1), pages);
}

/** Eventos de una página: el corte `shown[(page - 1) * PAGE_SIZE : page * PAGE_SIZE]` del baseline. */
export function pageSlice<T>(items: readonly T[], page: number): T[] {
  const current = clampPage(page, pageCount(items.length));
  const start = (current - 1) * PAGE_SIZE;
  return items.slice(start, start + PAGE_SIZE);
}

/** Intervalo observado de la fuente (`loaded.interval` del baseline), ya en segundos. */
export function observedInterval(decisions: readonly Decision[]): [number, number] | null {
  let first: number | null = null;
  let last: number | null = null;
  for (const decision of decisions) {
    if (decision.ts === null) continue;
    if (first === null || decision.ts < first) first = decision.ts;
    if (last === null || decision.ts > last) last = decision.ts;
  }
  return first === null || last === null ? null : [first, last];
}

/** Momento del evento en UTC, o `sin dato` cuando el motor no lo publicó (`traffic._when`). */
export function when(ts: number | null): string {
  if (ts === null) return 'sin dato';
  const date = new Date(ts * 1000);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
  );
}

/** `host:puerto` de un extremo del flujo; ausente se declara, no se deja vacío. */
export function endpoint(host: string | null, port: number | null): string | null {
  if (host === null) return null;
  return port === null ? host : `${host}:${port}`;
}

/** Tono de la insignia de decisión: ALLOW verde, BLOCK rojo, ALERT/REVIEW ámbar. */
export function actionTone(action: string): BadgeTone {
  if (action === 'ALLOW') return 'allow';
  if (action === 'BLOCK') return 'block';
  if (action === 'ALERT' || action === 'REVIEW') return 'alert';
  return 'neutral';
}

/**
 * Reloj del replay: segundos reproducidos de la fuente histórica (`services.replay_position`).
 *
 * Es lo único del replay que vive en el cliente: el **fotograma** (qué eventos son visibles, la
 * duración y los eventos sin `ts`) lo publica `GET /traffic/replay`, para no tener dos lógicas.
 * `now` es el instante monótono actual (`performance.now()`), inyectado para que la función sea
 * pura y comprobable: con `started` nulo devuelve el desplazamiento acumulado.
 */
export function replayPosition(
  started: number | null,
  offset: number,
  speed: number,
  now: number,
): number {
  if (started === null) return offset;
  return offset + Math.max(0, (now - started) / 1000) * speed;
}

/**
 * «Clase / umbral» del detalle (`traffic._detail`).
 *
 * El motor publica la clase predicha y el umbral del modelo juntos, o ninguno de los dos. Si falta
 * cualquiera, la fila se declara «sin dato»: un `0 / 0.000` sería un cero falso, no una medición.
 */
export function classThreshold(decision: Decision): string | null {
  const { predictedClass, modelThreshold } = decision.ml;
  if (predictedClass === null || modelThreshold === null) return null;
  return `${predictedClass} / ${modelThreshold.toFixed(3)}`;
}

/**
 * Texto del nombre observado, con la discrepancia SNI≠Host declarada (`traffic._name`).
 *
 * Sin dominio el baseline pinta la evidencia ausente («sin dato»), no un guion: `conflict` dice
 * que hay que pintar la insignia y `text` nulo que no hay nombre que pintar.
 */
export function observedName(decision: Decision): { text: string | null; conflict: boolean } {
  if (decision.observed.domainConflict) return { text: 'SNI≠Host', conflict: true };
  return { text: decision.observed.domain, conflict: false };
}

/**
 * Qué mide la columna «Prob. IA (ML)», sin prometer calibración: es una estimación estadística,
 * no una acreditación de identidad ni un criterio de decisión.
 */
export const ML_PROBABILITY_MEANING =
  'Estimación estadística no calibrada de que el flujo presenta características propias de un agente de IA. Random Forest';

/**
 * Celda «Prob. IA (ML)»: la probabilidad informativa de la fila, o `N/D` con su motivo.
 *
 * Dos decimales cuando el motor publicó número (`state === 'ok'`); cualquier otro estado —modelo
 * ausente, incompatible, features insuficientes, entrada inválida o deshabilitado— se declara
 * como `N/D` con el motivo que publicó el motor, nunca como un cero que parezca una medición.
 */
export function mlProbability(row: { readonly mlProbability: MlProbability }): {
  text: string;
  title: string;
  absent: boolean;
} {
  const { probability, state, reason } = row.mlProbability;
  if (state !== 'ok' || probability === null) {
    return {
      text: 'N/D',
      title: reason === '' ? 'Sin puntuación' : `Sin puntuación: ${reason}`,
      absent: true,
    };
  }
  return { text: probability.toFixed(2), title: ML_PROBABILITY_MEANING, absent: false };
}
