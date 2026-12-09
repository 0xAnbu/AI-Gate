import { getJson, postForm, postJson } from './client';
import { actionCounts, decodeDecisions, type Decision } from './decisions';
import type { components } from './generated/schema';
import { counts, isRecord, numberOf, text } from './narrow';
import { safeFileName } from './upload';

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
    /**
     * Versiones del bundle E5 que el motor usó (`engine.monitor` → `ml.model_versions`). Es la
     * identidad del modelo que entra en la clave de caché; vacía cuando no se pidió o cuando no
     * hay bundle, y en ese caso no se inventa ninguna.
     */
    readonly modelVersions: readonly string[];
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
      modelVersions: Array.isArray(ml.model_versions)
        ? ml.model_versions.filter((version): version is string => typeof version === 'string')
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

/**
 * Carga un fichero de eventos validado por el servidor; devuelve la fuente publicada.
 *
 * El nombre que viaja es el saneado (`safeFileName`): sin rutas, sin caracteres de control y
 * acotado. El servidor solo usa su extensión, y nombra la fuente por el `sha256` del contenido —
 * por eso subir dos veces el mismo contenido devuelve **la misma** fuente en vez de crear otra—.
 */
export function uploadSource(file: File): Promise<SourceOut> {
  const form = new FormData();
  form.append('file', file, safeFileName(file.name));
  return postForm<SourceOut>('/sources/upload', form);
}

/**
 * Fotograma de reproducción publicado por el servidor (`GET /traffic/replay`).
 *
 * El fotograma lo decide el backend (`services.replay_frame`): qué eventos son visibles en cada
 * instante, cuánto dura la fuente y cuántos eventos no tienen `ts`. El cliente solo aporta el
 * reloj de pared de la reproducción (`offset` y `speed`) y pinta lo que recibe, sin reinterpretar
 * eventos ni decisiones.
 */
export interface ReplayFrame {
  readonly position: number;
  readonly speed: number;
  readonly revealed: readonly Decision[];
  readonly duration: number;
  readonly untimed: number;
  readonly done: boolean;
}

/**
 * Identidad del cálculo de MONITOR que el operador está viendo.
 *
 * Se envía con las lecturas derivadas (`/traffic/replay`) para que el servidor compruebe la
 * vigencia: si la fuente o la revisión cambiaron desde el cálculo, contesta `stale` en vez de
 * servir un fotograma de otros datos. Es la huella del backend, no una comparación del navegador.
 */
export interface SeenIdentity {
  readonly sourceFingerprint: string | null;
  readonly refDigest: string | null;
}

/** Fotograma del replay para un instante del reloj de reproducción. */
export async function fetchReplayFrame(
  selection: MonitorSelection,
  position: number,
  speed: number,
  seen: SeenIdentity | null = null,
): Promise<ReplayFrame> {
  const query = new URLSearchParams({
    source_id: selection.sourceId,
    ref: selection.ref,
    manifest_agent: String(selection.manifestAgent),
    use_model: String(selection.useModel),
    offset: position.toFixed(3),
    speed: String(speed),
  });
  if (seen?.sourceFingerprint != null) query.set('source_fingerprint', seen.sourceFingerprint);
  if (seen?.refDigest != null) query.set('ref_digest', seen.refDigest);
  const result = await getJson<unknown>(`/traffic/replay?${query.toString()}`);
  const view = isRecord(result) ? result : {};
  const frame = isRecord(view.frame) ? view.frame : {};
  const decoded = decodeDecisions(Array.isArray(frame.revealed) ? frame.revealed : []);
  return {
    position: numberOf(view.position) ?? position,
    speed: numberOf(view.speed) ?? speed,
    revealed: decoded.decisions,
    duration: numberOf(frame.duration) ?? 0,
    untimed: numberOf(frame.untimed) ?? 0,
    done: frame.done === true,
  };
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
