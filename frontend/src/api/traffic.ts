import { getJson, postForm, postJson } from './client';
import { actionCounts, decodeDecisions, type Decision } from './decisions';
import type { components } from './generated/schema';
import { counts, isRecord, numberOf, text } from './narrow';

export type SourceOut = components['schemas']['SourceOut'];
export type MonitorOut = components['schemas']['MonitorOut'];

/** Selección del operador para MONITOR y sus lecturas derivadas (la misma tupla del servidor). */
export interface MonitorSelection {
  readonly sourceId: string;
  readonly ref: string;
  readonly manifestAgent: boolean;
  readonly useModel: boolean;
}

/**
 * Resultado de MONITOR con su identidad de cálculo.
 *
 * `MonitorOut` declara `additionalProperties: true` y el motor publica además `events`,
 * `actions`, `revision`, `unit`, `ml`, `mode` y `effective_state`
 * (`src/aigate/policy/engine.py:544-554`, proyectado en `api/routes/traffic.py:104-124`). Se leen
 * aquí una vez, con sus nombres de dominio, y quedan registrados como hueco del contrato.
 */
export interface MonitorResult {
  /** Huella de la fuente evaluada; con ella se comprueba la vigencia de un cálculo previo. */
  readonly sourceFingerprint: string | null;
  /** Identidad de la revisión evaluada (`ref` + `digest`), tal como la publica el motor. */
  readonly ref: { readonly ref: string; readonly digest: string } | null;
  readonly decisions: readonly Decision[];
  /** Eventos ilegibles descartados por el analizador: se declaran, no se ocultan. */
  readonly rejected: number;
  readonly actions: Readonly<Record<string, number>>;
  readonly ml: {
    readonly states: Readonly<Record<string, number>>;
    readonly reasons: readonly string[];
  };
  /** Tipo de procedencia que el motor asoció a la fuente (p. ej. `LAB_DEMO`), si la publica. */
  readonly provenanceKind: string | null;
  /** Etiqueta experimental de la sesión del inventario privado, si la fuente la trae. */
  readonly sessionLabel: string | null;
  readonly revisions: {
    readonly revision: string | null;
    readonly events: number;
    readonly unit: string;
    readonly mode: string;
    readonly effectiveState: string;
    readonly notes: readonly string[];
  };
}

function notesOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((note): note is string => typeof note === 'string')
    : [];
}

function refOf(value: unknown): MonitorResult['ref'] {
  if (!isRecord(value)) return null;
  const ref = text(value.ref);
  const digest = text(value.digest);
  return ref === '' ? null : { ref, digest };
}

/** Lectura del resultado de MONITOR: tipada, sin `any` y sin inventar campos. */
export function monitorResultOf(result: MonitorOut): MonitorResult {
  const view: unknown = result;
  const extras = isRecord(view) ? view : {};
  const key = isRecord(extras.key) ? extras.key : {};
  const decoded = decodeDecisions(Array.isArray(result.decisions) ? result.decisions : []);
  const ml = isRecord(extras.ml) ? extras.ml : {};
  const provenance = isRecord(extras.provenance) ? text(extras.provenance.kind) : '';
  return {
    sourceFingerprint: text(key.source) || null,
    ref: refOf(key.ref),
    decisions: decoded.decisions,
    rejected: decoded.rejected,
    actions: actionCounts(extras.actions, result.counts),
    ml: {
      states: counts(ml.states),
      reasons: Array.isArray(ml.reasons)
        ? ml.reasons.filter((reason): reason is string => typeof reason === 'string')
        : [],
    },
    provenanceKind: provenance === '' ? null : provenance,
    sessionLabel:
      result.session === null || result.session === undefined
        ? null
        : (result.session.label ?? null),
    revisions: {
      revision: text(extras.revision) || null,
      events: numberOf(extras.events) ?? decoded.decisions.length,
      unit: text(extras.unit, 'eventos'),
      mode: text(extras.mode, 'MONITOR'),
      effectiveState: text(extras.effective_state, 'not_applied'),
      notes: notesOf(extras.notes),
    },
  };
}

/** Fuentes que el servidor publica (`GET /sources`); ninguna ruta la elige el cliente. */
export function fetchSources(): Promise<SourceOut[]> {
  return getJson<SourceOut[]>('/sources');
}

/** MONITOR sobre una fuente publicada y una revisión guardada. Sin efectos de red. */
export async function runMonitor(selection: MonitorSelection): Promise<MonitorResult> {
  const result = await postJson<MonitorOut>('/traffic/monitor', {
    source_id: selection.sourceId,
    ref: selection.ref,
    manifest_agent: selection.manifestAgent,
    use_model: selection.useModel,
  });
  return monitorResultOf(result);
}

/** Carga un fichero de eventos validado por el servidor; devuelve la fuente publicada. */
export function uploadSource(file: File): Promise<SourceOut> {
  const form = new FormData();
  form.append('file', file, file.name);
  return postForm<SourceOut>('/sources/upload', form);
}

/** Recuento por categoría del conjunto evaluado (`services.category_counts`). */
export function categoryCounts(decisions: readonly Decision[]): Record<string, number> {
  const tally = new Map<string, number>();
  for (const decision of decisions) {
    const key = decision.observed.category ?? 'sin evidencia';
    tally.set(key, (tally.get(key) ?? 0) + 1);
  }
  // `Counter.most_common()`: mayor recuento primero; `sort` es estable, así que los empates
  // conservan el orden de aparición de las categorías.
  return Object.fromEntries([...tally.entries()].sort((a, b) => b[1] - a[1]));
}
