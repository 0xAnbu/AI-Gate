import type { Decision } from '../api/decisions';
import type { ExecutionState } from '../api/system';
import type { BadgeTone } from '../components/ui/Badge/Badge';

/** Tamaño de página del baseline (`traffic.PAGE_SIZE`). */
export const PAGE_SIZE = 25;

/** Velocidades del replay, en el orden del prototipo (`traffic.SPEEDS`). */
export const SPEEDS: Readonly<Record<string, number>> = {
  '1×': 1,
  '5×': 5,
  '20×': 20,
  '100×': 100,
};
export const DEFAULT_SPEED = '5×';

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
  'Score ML',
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

/** Opciones de cada faceta, ordenadas como en el baseline (`services.facet_options`). */
export function facetOptions(
  decisions: readonly Decision[],
): Readonly<Record<FilterKey, readonly string[]>> {
  const values: Record<FilterKey, Set<string>> = {
    scope: new Set(),
    category: new Set(),
    action: new Set(),
    rule: new Set(),
    protocol: new Set(),
    direction: new Set(),
  };
  for (const decision of decisions) {
    const facets = facetValues(decision);
    for (const key of FILTER_KEYS) values[key].add(facets[key]);
  }
  return {
    scope: [...values.scope].sort(),
    category: [...values.category].sort(),
    action: [...values.action].sort(),
    rule: [...values.rule].sort(),
    protocol: [...values.protocol].sort(),
    direction: [...values.direction].sort(),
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
 * Fotograma del replay: decisiones reveladas tras `position` segundos de la línea de tiempo.
 *
 * Orden y separaciones salen de los timestamps; los eventos sin instante no se reproducen y se
 * cuentan aparte. Solo presentación: no instala ni modifica nada (`services.replay_frame`).
 */
export function replayFrame(
  decisions: readonly Decision[],
  position: number,
): {
  revealed: Decision[];
  duration: number;
  untimed: number;
  done: boolean;
} {
  const timed = decisions
    .filter((decision): decision is Decision & { ts: number } => decision.ts !== null)
    .sort((a, b) => a.ts - b.ts);
  if (timed.length === 0) {
    return { revealed: [], duration: 0, untimed: decisions.length, done: true };
  }
  const start = timed[0]?.ts ?? 0;
  const duration = (timed[timed.length - 1]?.ts ?? start) - start;
  return {
    revealed: timed.filter((decision) => decision.ts - start <= position),
    duration,
    untimed: decisions.length - timed.length,
    done: position >= duration,
  };
}

/**
 * Reloj del replay: segundos reproducidos de la fuente histórica (`services.replay_position`).
 *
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

/** Distinciones del maestro §2 para un evento, cada una con su procedencia (`evidence_classes`). */
export function evidenceClasses(
  decision: Decision,
  session: { readonly label: string } | null,
): { class: string; basis: string }[] {
  const out: { class: string; basis: string }[] = [];
  const category = decision.observed.category;
  if (category === 'PROVIDER_API' || category === 'PROVIDER_AUX') {
    out.push({
      class: 'Servicio de IA (destino)',
      basis: `categoría ${category} por provenance-rules-v1 (nombre o IP observados)`,
    });
  }
  if (decision.scope.provenance === 'historical' && decision.scope.agent !== null) {
    out.push({
      class: 'Contexto de agente (histórico)',
      basis: 'perímetro registrado en el manifiesto; no acredita pertenencia actual',
    });
  } else if (decision.scope.provenance === 'external') {
    out.push({ class: 'Fuera del perímetro', basis: decision.scope.evidence });
  }
  const ml = decision.ml;
  if (ml.status === 'ok' && ml.predictedClass === 1) {
    out.push({
      class: 'Comportamiento agent-like (estadístico)',
      basis:
        `score ${(ml.score ?? 0).toFixed(3)} ≥ umbral del modelo ` +
        `${(ml.modelThreshold ?? 0).toFixed(3)}; no es identidad ni probabilidad calibrada`,
    });
  }
  if (session !== null) {
    const meaning =
      {
        AGENT_ASSOCIATED_SESSION: 'agente (etiqueta experimental de la sesión)',
        AUTOMATION_NON_AI: 'automatización convencional (etiqueta experimental)',
        HUMAN_REFERENCE: 'referencia humana (etiqueta experimental)',
      }[session.label] ?? `${session.label} (etiqueta experimental)`;
    out.push({
      class: meaning,
      basis: 'inventario de la sesión; describe la sesión, no este flujo, y no acredita identidad',
    });
  }
  if (out.length === 0) {
    out.push({ class: 'Desconocido', basis: 'sin evidencia de categoría, ámbito ni ML' });
  }
  return out;
}

/** Texto del nombre observado, con la discrepancia SNI≠Host declarada (`traffic._name`). */
export function observedName(decision: Decision): { text: string; conflict: boolean } {
  if (decision.observed.domainConflict) return { text: 'SNI≠Host', conflict: true };
  return { text: decision.observed.domain ?? '—', conflict: false };
}

/** Score ML formateado, o el estado publicado cuando no hay puntuación (`traffic._score`). */
export function mlScore(decision: Decision): { text: string; absent: boolean } {
  if (decision.ml.status !== 'ok' || decision.ml.score === null) {
    return { text: decision.ml.status, absent: true };
  }
  return { text: decision.ml.score.toFixed(3), absent: false };
}
