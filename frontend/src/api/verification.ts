import { getJson, postJson } from './client';
import { flag, isRecord, numberOf, text, type PublishedReason } from './narrow';

/**
 * Verificación independiente de conectividad (`POST /verification`, `GET /verification/evidence`).
 *
 * El veredicto lo publica el **backend**: aquí solo se lee. Una respuesta 2xx de esta ruta
 * significa «la sonda se ejecutó y su evidencia quedó registrada», nunca «el bloqueo funciona»: eso
 * lo dice `verdicts[].verdict` junto con `verified`, y una comprobación fallida llega en un 200 con
 * evidencia igual de válida. Por eso nada de esta lectura deriva el veredicto del código HTTP, ni
 * de `stable`, ni de la revisión efectiva.
 *
 * La evidencia es del journal del servidor (`{id, created_at} | payload`), y `id` es su
 * **`event_id`**: la lista se indexa por él, nunca por la posición en el array —el orden cambia
 * cuando se registra una verificación nueva—. `GET /verification/evidence` envuelve cada entrada
 * como `{evidence, current}`, donde `current` es el juicio de vigencia del servidor (mismo token
 * efectivo que el último estado consultado); una evidencia histórica no se presenta como actual.
 */

/** Qué se observó: el puerto de la excepción, el bloqueado y el control externo. */
export interface EvidenceEndpoints {
  readonly host: string | null;
  readonly allowedPort: number | null;
  readonly blockedPort: number | null;
}

/** Resultado de una sonda concreta (`agent_*`, `child_*`, `external_*`). */
export interface ProbeResult {
  /** `agent`, `child` o `external`. */
  readonly who: string;
  /** `allowed` o `blocked`. */
  readonly port: string;
  readonly ok: boolean;
  readonly outcome: string;
  readonly httpStatus: number | null;
  readonly elapsedMs: number | null;
}

/** Veredicto publicado, con su motivo: `missing` explica qué falta para acreditarlo. */
export interface VerificationVerdict {
  readonly port: string;
  /** `block`, `exception`, `reachable` o `external_control`. */
  readonly kind: string;
  /** Texto del backend, literal (`bloqueo verificado`, `conectividad no verificada`, …). */
  readonly verdict: string;
  readonly verified: boolean;
  readonly ruleId: string | null;
  /** Qué impide acreditarlo; vacío cuando el veredicto es positivo. */
  readonly missing: readonly string[];
  /** Evidencia previa en la que el destino era alcanzable (`bloqueo verificado` la exige). */
  readonly baselineEvidence: string | null;
}

/** Decisión de política del motor para el intento fijo (motor de políticas) y si su regla está en el plan. */
export interface ExpectedAttempt {
  readonly port: string;
  /** `BLOCK`, `ALLOW`, `REVIEW` o `?` cuando no se pudo evaluar. */
  readonly action: string;
  readonly ruleId: string | null;
  readonly installed: boolean;
}

/** Correlación de la sonda con la revisión efectiva del helper y con el almacén. */
export interface EvidenceCorrelation {
  readonly state: string;
  readonly label: string;
  readonly agent: string | null;
  readonly effectiveRevision: string | null;
  readonly effectiveDigest: string | null;
  readonly storeDigest: string | null;
  readonly namespace: string | null;
  readonly generation: number | null;
}

export interface EvidenceRevision {
  readonly revision: string | null;
  readonly digest: string | null;
}

/** Una evidencia de verificación completa, tal como quedó registrada. */
export interface VerificationEvidence {
  /** `event_id` de la evidencia: la clave, nunca el índice. */
  readonly id: string;
  readonly createdAt: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  /** Agente del laboratorio cuyo perímetro se sondeó (identidad del contexto). */
  readonly agent: string;
  readonly process: { readonly pid: number | null; readonly startTime: number | null };
  readonly namespace: string | null;
  readonly helperVersion: string | null;
  /**
   * Por qué no se pudo consultar al helper, si no se pudo.
   *
   * El backend publica `helper_error` como **cadena** `"<código>: <detalle>"`
   * (`application/services/verification.py`: `f"{error.code}: {error}"`), no como objeto: aquí se
   * separa el código de su detalle una sola vez para poder nombrar la causa y enseñar el resto como
   * texto.
   */
  readonly helperReason: PublishedReason | null;
  readonly stable: boolean;
  readonly kernelConsistent: boolean;
  readonly effective: EvidenceRevision | null;
  readonly correlation: EvidenceCorrelation;
  readonly endpoints: EvidenceEndpoints;
  readonly probes: readonly ProbeResult[];
  readonly countersBefore: Readonly<Record<string, number>>;
  readonly countersAfter: Readonly<Record<string, number>>;
  readonly counterDelta: Readonly<Record<string, number>>;
  readonly expected: readonly ExpectedAttempt[];
  readonly verdicts: readonly VerificationVerdict[];
  readonly servers: {
    readonly started: boolean;
    readonly ready: Readonly<Record<string, boolean>>;
  };
  readonly note: string;
}

/** Entrada de la lista: la evidencia y el juicio de vigencia del servidor. */
export interface EvidenceEntry {
  readonly evidence: VerificationEvidence;
  /** `true` solo si sigue describiendo la revisión efectiva actual. */
  readonly current: boolean;
}

/**
 * Causa publicada en `helper_error` como cadena (`"helper_unavailable: …"`).
 *
 * Un objeto `{code, message}` no es la forma del contrato: se descarta (devolvería una causa que el
 * servidor no publicó). Un texto sin `:` se toma entero como código, que es lo único que se sabe.
 */
function helperReasonOf(value: unknown): PublishedReason | null {
  const raw = text(value).trim();
  if (raw === '') return null;
  const separator = raw.indexOf(':');
  if (separator < 0) return { code: raw, message: '' };
  return { code: raw.slice(0, separator).trim(), message: raw.slice(separator + 1).trim() };
}

function probesOf(value: unknown): ProbeResult[] {
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, raw]) => {
    const [who, port] = key.split('_');
    if (!isRecord(raw) || who === undefined || port === undefined) return [];
    return [
      {
        who,
        port,
        ok: flag(raw.ok),
        outcome: text(raw.outcome, 'sin resultado'),
        httpStatus: numberOf(raw.http_status),
        elapsedMs: numberOf(raw.elapsed_ms),
      },
    ];
  });
}

function verdictsOf(value: unknown): VerificationVerdict[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!isRecord(item)) return [];
    const verdict = text(item.verdict);
    if (verdict === '') return [];
    const baseline = isRecord(item.baseline) ? text(item.baseline.evidence) || null : null;
    return [
      {
        port: text(item.port),
        kind: text(item.kind, 'unknown'),
        verdict,
        verified: item.verified === true,
        ruleId: text(item.rule_id) || null,
        missing: (Array.isArray(item.missing) ? item.missing : []).flatMap((reason) =>
          typeof reason === 'string' ? [reason] : [],
        ),
        baselineEvidence: baseline,
      },
    ];
  });
}

function expectedOf(value: unknown): ExpectedAttempt[] {
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([port, raw]) => {
    if (!isRecord(raw)) return [];
    return [
      {
        port,
        action: text(raw.action, '?'),
        ruleId: text(raw.rule_id) || null,
        installed: raw.installed === true,
      },
    ];
  });
}

function revisionOf(value: unknown): EvidenceRevision | null {
  if (!isRecord(value)) return null;
  return { revision: text(value.revision) || null, digest: text(value.digest) || null };
}

function correlationOf(value: unknown): EvidenceCorrelation {
  const view = isRecord(value) ? value : {};
  const effective = isRecord(view.effective) ? view.effective : {};
  return {
    state: text(view.state, 'unknown'),
    label: text(view.label, 'Desconocida'),
    agent: text(view.agent) || null,
    effectiveRevision: text(effective.revision) || null,
    effectiveDigest: text(effective.digest) || null,
    storeDigest: text(view.store_digest) || null,
    namespace: text(view.namespace) || null,
    generation: numberOf(view.generation),
  };
}

function endpointsOf(value: unknown): EvidenceEndpoints {
  const view = isRecord(value) ? value : {};
  return {
    host: text(view.host) || null,
    allowedPort: numberOf(view.allowed_port),
    blockedPort: numberOf(view.blocked_port),
  };
}

function serversOf(value: unknown): VerificationEvidence['servers'] {
  const view = isRecord(value) ? value : {};
  const ready = isRecord(view.ready) ? view.ready : {};
  const flags: Record<string, boolean> = {};
  for (const [name, published] of Object.entries(ready)) flags[name] = published === true;
  return { started: view.started === true, ready: flags };
}

/**
 * Una evidencia publicada. `null` sin `event_id`: una entrada sin clave no se puede representar ni
 * seleccionar sin caer en el índice del array, que es justo lo que no se hace.
 */
function evidenceOf(raw: unknown): VerificationEvidence | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  if (id === '') return null;
  const process = isRecord(raw.process) ? raw.process : {};
  const counters = (value: unknown): Record<string, number> => {
    if (!isRecord(value)) return {};
    const out: Record<string, number> = {};
    for (const [name, amount] of Object.entries(value)) {
      const parsed = numberOf(amount);
      if (parsed !== null) out[name] = parsed;
    }
    return out;
  };
  return {
    id,
    createdAt: text(raw.created_at),
    startedAt: text(raw.started_at),
    finishedAt: text(raw.finished_at),
    agent: text(raw.agent),
    process: { pid: numberOf(process.pid), startTime: numberOf(process.starttime) },
    namespace: text(raw.namespace) || null,
    helperVersion: text(raw.helper_version) || null,
    helperReason: helperReasonOf(raw.helper_error),
    stable: raw.stable === true,
    kernelConsistent: raw.kernel_consistent === true,
    effective: revisionOf(raw.effective),
    correlation: correlationOf(raw.correlation),
    endpoints: endpointsOf(raw.endpoints),
    probes: probesOf(raw.probes),
    countersBefore: counters(raw.counters_before),
    countersAfter: counters(raw.counters_after),
    counterDelta: counters(raw.counter_delta),
    expected: expectedOf(raw.expected),
    verdicts: verdictsOf(raw.verdicts),
    servers: serversOf(raw.servers),
    note: text(raw.note),
  };
}

/** Evidencias registradas (la más reciente primero) con la vigencia que juzga el servidor. */
export async function fetchVerificationEvidence(limit = 50): Promise<{
  readonly evidences: readonly EvidenceEntry[];
  readonly statusAt: string | null;
}> {
  const raw = await getJson<Record<string, unknown>>(`/verification/evidence?limit=${limit}`);
  return {
    evidences: (Array.isArray(raw.evidences) ? raw.evidences : []).flatMap((item) => {
      if (!isRecord(item)) return [];
      const evidence = evidenceOf(item.evidence);
      return evidence === null ? [] : [{ evidence, current: item.current === true }];
    }),
    statusAt: text(raw.status_at) || null,
  };
}

/**
 * Ejecuta la verificación ahora: sondeo del laboratorio y una evidencia nueva en el journal.
 *
 * Es una acción explícita del operador. El servidor responde 409 cuando no hay agente observable;
 * un 201 con evidencia **no** implica bloqueo verificado (ver `verdicts`).
 */
export async function runVerification(): Promise<VerificationEvidence> {
  const raw = await postJson<Record<string, unknown>>('/verification', {});
  const evidence = evidenceOf(raw.evidence);
  if (evidence === null) throw new Error('el contrato no devolvió la evidencia de la verificación');
  return evidence;
}
