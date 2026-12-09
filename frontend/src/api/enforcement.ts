import { getJson, postJson } from './client';
import { isRecord, numberOf, text } from './narrow';

/**
 * Estado del helper y de sus comprobaciones previas (`GET /enforcement/status`).
 *
 * El contrato declara la ruta con `additionalProperties: true`, así que el tipo generado no sirve
 * para pintar: aquí se estrechan los campos que la consola representa. Nada de esta lectura
 * ejecuta operaciones privilegiadas.
 */
export interface HelperCheck {
  readonly check: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface Correlation {
  readonly state: string;
  readonly label: string;
  readonly effectiveRevision: string | null;
  readonly effectiveDigest: string | null;
}

/**
 * Último estado consultado del helper, en la **forma que publica el contrato**:
 * `record.response.namespace` es una cadena (`scope_id`), `response.effective` un objeto
 * `{revision, digest}` y `response.recovery` un `{code, message}` curado o `null`. Una lectura
 * distinta (por ejemplo `response.current.*`) deja estos campos en «—» sin que nada falle, así que
 * `tests/status-shape.test.ts` los contrasta con una respuesta real de la API.
 */
export interface HelperRecord {
  readonly at: string;
  readonly ok: boolean;
  readonly error: string | null;
  readonly helperVersion: string | null;
  readonly scopeVerified: boolean;
  readonly kernelConsistent: boolean | null;
  readonly namespace: string | null;
  readonly effectiveRevision: string | null;
  readonly effectiveDigest: string | null;
  /** Recuperación declarada por el helper en esta consulta (`netns_changed`, `foreign_table`…). */
  readonly recoveryCode: string | null;
  /** Qué debe hacer el operador; texto curado del contrato, nunca el detalle del helper. */
  readonly recoveryMessage: string | null;
}

export interface HelperStatus {
  /** `null` cuando nadie ha consultado al helper todavía (el baseline lo llama «sin consultas»). */
  readonly record: HelperRecord | null;
  readonly checks: readonly HelperCheck[];
  readonly correlation: Correlation;
  readonly applyReady: boolean;
  readonly unresolved: number;
}

/** Una operación de red registrada por la consola (`GET /operations`). */
export interface Operation {
  readonly id: string;
  readonly kind: string;
  readonly state: string;
  readonly label: string;
  readonly createdAt: string;
  readonly revision: string | null;
  readonly historical: boolean;
  readonly requestId: string;
  readonly attempts: number;
  /** `true` cuando el journal conoce el desenlace; `false` = resultado desconocido. */
  readonly resolved: boolean;
}

function checksOf(value: unknown): HelperCheck[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!isRecord(item)) return [];
    const check = text(item.check);
    if (check === '') return [];
    return [{ check, ok: item.ok === true, detail: text(item.detail) }];
  });
}

function statusOf(raw: unknown): HelperStatus {
  const view = isRecord(raw) ? raw : {};
  const record = isRecord(view.record) ? view.record : null;
  const response = record !== null && isRecord(record.response) ? record.response : null;
  const effective = response !== null && isRecord(response.effective) ? response.effective : null;
  const recovery = response !== null && isRecord(response.recovery) ? response.recovery : null;
  const error = record !== null && isRecord(record.error) ? record.error : null;
  const correlation = isRecord(view.correlation) ? view.correlation : {};
  const correlated = isRecord(correlation.effective) ? correlation.effective : null;
  return {
    record:
      record === null
        ? null
        : {
            at: text(record.at),
            ok: response !== null && response.ok === true,
            error: error !== null ? text(error.message) || null : null,
            helperVersion: response !== null ? text(response.helper_version) || null : null,
            scopeVerified: response !== null && response.scope_verified === true,
            kernelConsistent:
              response !== null && typeof response.kernel_consistent === 'boolean'
                ? response.kernel_consistent
                : null,
            // `_response()` publica el `scope_id` como cadena, no el objeto `namespace` del helper.
            namespace: response !== null ? text(response.namespace) || null : null,
            effectiveRevision: effective !== null ? text(effective.revision) || null : null,
            effectiveDigest: effective !== null ? text(effective.digest) || null : null,
            recoveryCode: recovery !== null ? text(recovery.code) || null : null,
            recoveryMessage: recovery !== null ? text(recovery.message) || null : null,
          },
    checks: checksOf(view.checks),
    correlation: {
      state: text(correlation.state, 'unknown'),
      label: text(correlation.label, 'Desconocida'),
      // La correlación publica `effective` con la misma forma que la respuesta del helper.
      effectiveRevision: correlated !== null ? text(correlated.revision) || null : null,
      effectiveDigest: correlated !== null ? text(correlated.digest) || null : null,
    },
    applyReady: view.apply_ready === true,
    unresolved: Array.isArray(view.unresolved) ? view.unresolved.length : 0,
  };
}

function operationOf(raw: unknown): Operation | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  if (id === '') return null;
  return {
    id,
    kind: text(raw.kind),
    state: text(raw.state),
    label: text(raw.label),
    createdAt: text(raw.created_at),
    revision: text(raw.revision) || null,
    historical: raw.historical === true,
    requestId: text(raw.request_id),
    attempts: numberOf(raw.attempts) ?? 0,
    resolved: raw.resolved === true,
  };
}

export async function fetchHelperStatus(): Promise<HelperStatus> {
  return statusOf(await getJson<unknown>('/enforcement/status'));
}

/** Consulta explícita al helper: es una lectura privilegiada, nunca automática. */
export async function refreshHelperStatus(): Promise<HelperStatus> {
  return statusOf(await postJson<unknown>('/enforcement/status/refresh', {}));
}

export async function fetchOperations(): Promise<{
  operations: readonly Operation[];
  unresolved: readonly Operation[];
}> {
  const raw = await getJson<Record<string, unknown>>('/operations?limit=30');
  const parse = (value: unknown): Operation[] =>
    (Array.isArray(value) ? value : []).flatMap((item) => {
      const operation = operationOf(item);
      return operation === null ? [] : [operation];
    });
  return { operations: parse(raw.operations), unresolved: parse(raw.unresolved) };
}

/** Evidencia de conectividad registrada (`GET /verification/evidence`). */
export interface ConnectivityEvidence {
  readonly id: string;
  readonly createdAt: string;
  readonly effectiveRevision: string | null;
  readonly verdicts: readonly { readonly kind: string; readonly verdict: string }[];
  readonly stable: boolean;
}

function evidenceOf(raw: unknown): ConnectivityEvidence | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  if (id === '') return null;
  const effective = isRecord(raw.effective) ? raw.effective : {};
  return {
    id,
    createdAt: text(raw.created_at),
    effectiveRevision: text(effective.revision) || null,
    verdicts: (Array.isArray(raw.verdicts) ? raw.verdicts : []).flatMap((item) => {
      if (!isRecord(item) || text(item.kind) === '') return [];
      return [{ kind: text(item.kind), verdict: text(item.verdict) }];
    }),
    stable: raw.stable === true,
  };
}

/** Evidencias de conectividad publicadas; el registro lo escribe la verificación real. */
export async function fetchEvidence(): Promise<{
  evidences: readonly ConnectivityEvidence[];
  statusAt: string | null;
}> {
  const raw = await getJson<Record<string, unknown>>('/verification/evidence');
  return {
    evidences: (Array.isArray(raw.evidences) ? raw.evidences : []).flatMap((item) => {
      const evidence = evidenceOf(item);
      return evidence === null ? [] : [evidence];
    }),
    statusAt: text(raw.status_at) || null,
  };
}

/** Motivo de una comprobación fallida que impide preparar una operación concreta. */
export function blockingChecks(
  checks: readonly HelperCheck[],
  kind: 'apply' | 'rollback' | 'cleanup',
): HelperCheck[] {
  const required: Readonly<Record<typeof kind, readonly string[]>> = {
    apply: ['helper', 'versión', 'agente acreditado', 'namespace', 'recuperación', 'pendiente'],
    rollback: ['helper', 'versión', 'agente acreditado', 'namespace', 'recuperación', 'pendiente'],
    cleanup: ['helper', 'versión', 'agente acreditado', 'namespace'],
  };
  return checks.filter((check) => required[kind].includes(check.check) && !check.ok);
}

/**
 * Confirmación preparada (`POST /enforcement/prepare` y `GET /confirmations/{id}`).
 *
 * Es la vista del operador sobre lo que el servidor persistió: revisión guardada, digest, ámbito,
 * identidad acreditada, caducidad y generación observada. El token de estado y la petición exacta
 * **no** viajan al navegador: la UI transporta el identificador y el servidor decide.
 */
export interface Confirmation {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly state: string;
  readonly revision: string | null;
  readonly digest: string | null;
  readonly target: string | null;
  readonly namespace: string | null;
  readonly removesAll: boolean;
  readonly invalidReasons: readonly string[];
  readonly expired: boolean;
  readonly consumed: boolean;
  readonly expiresIn: number;
}

function confirmationOf(raw: unknown): Confirmation | null {
  if (!isRecord(raw)) return null;
  const id = text(raw.id);
  if (id === '') return null;
  return {
    id,
    kind: text(raw.kind),
    label: text(raw.label),
    createdAt: text(raw.created_at),
    expiresAt: text(raw.expires_at),
    state: text(raw.state, 'unknown'),
    revision: text(raw.revision) || null,
    digest: text(raw.digest) || null,
    target: text(raw.target) || null,
    namespace: text(raw.namespace) || null,
    removesAll: raw.removes_all === true,
    invalidReasons: (Array.isArray(raw.invalid_reasons) ? raw.invalid_reasons : []).flatMap(
      (item) => (typeof item === 'string' ? [item] : []),
    ),
    expired: raw.expired === true,
    consumed: raw.consumed === true,
    expiresIn: numberOf(raw.expires_in) ?? 0,
  };
}

/** Una reconciliación observada por la consola (`GET /operations/recoveries`). */
export interface PendingRecovery {
  readonly at: string;
  readonly source: string;
  readonly reconciled: string;
  readonly code: string | null;
  readonly action: string;
}

function recoveryOf(raw: unknown): PendingRecovery | null {
  if (!isRecord(raw)) return null;
  const at = text(raw.at);
  if (at === '') return null;
  return {
    at,
    source: text(raw.source),
    reconciled: text(raw.reconciled),
    code: text(raw.code) || null,
    action: text(raw.action),
  };
}

/** Prepara una operación de red: persiste la petición exacta antes de cualquier envío. */
export async function prepareOperation(
  kind: 'apply' | 'rollback' | 'cleanup' | 'rebind',
  ref?: string,
): Promise<Confirmation> {
  const raw = await postJson<Record<string, unknown>>('/enforcement/prepare', {
    kind,
    ...(ref === undefined ? {} : { ref }),
  });
  const confirmation = confirmationOf(raw.confirmation);
  if (confirmation === null) throw new Error('el contrato no devolvió la confirmación preparada');
  return confirmation;
}

/** Estado de una confirmación emitida (lectura pura: no la consume ni la invalida). */
export async function fetchConfirmation(id: string): Promise<Confirmation> {
  const raw = await getJson<Record<string, unknown>>(`/confirmations/${id}`);
  const confirmation = confirmationOf(raw.confirmation);
  if (confirmation === null)
    throw new Error('el contrato no devolvió el estado de la confirmación');
  return confirmation;
}

/** Consume la confirmación y envía una única petición idempotente. */
export async function confirmOperation(
  id: string,
  acknowledgeRemoval: boolean,
): Promise<Operation> {
  const raw = await postJson<Record<string, unknown>>('/enforcement/confirm', {
    confirmation_id: id,
    acknowledge_removal: acknowledgeRemoval,
  });
  const operation = operationOf(raw.operation);
  if (operation === null) throw new Error('el contrato no devolvió la operación confirmada');
  return operation;
}

/** Resuelve una operación de resultado desconocido reenviando **la misma** petición. */
export async function resolveOperation(id: string): Promise<Operation> {
  const raw = await postJson<Record<string, unknown>>(`/operations/${id}/resolve`, {});
  const operation = operationOf(raw.operation);
  if (operation === null) throw new Error('el contrato no devolvió la operación resuelta');
  return operation;
}

/** Recuperaciones ya observadas por la consola; `unreadable` distingue «ninguna» de «no se pudo». */
export async function fetchRecoveries(): Promise<{
  recoveries: readonly PendingRecovery[];
  unreadable: boolean;
}> {
  const raw = await getJson<Record<string, unknown>>('/operations/recoveries');
  return {
    recoveries: (Array.isArray(raw.recoveries) ? raw.recoveries : []).flatMap((item) => {
      const recovery = recoveryOf(item);
      return recovery === null ? [] : [recovery];
    }),
    unreadable: raw.unreadable === true,
  };
}
