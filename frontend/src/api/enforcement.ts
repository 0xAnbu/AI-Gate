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

export interface HelperStatus {
  /** `null` cuando nadie ha consultado al helper todavía (el baseline lo llama «sin consultas»). */
  readonly record: {
    readonly at: string;
    readonly ok: boolean;
    readonly error: string | null;
    readonly helperVersion: string | null;
    readonly scopeVerified: boolean;
    readonly kernelConsistent: boolean | null;
    readonly namespace: string | null;
  } | null;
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
  const current = response !== null && isRecord(response.current) ? response.current : null;
  const effective = current !== null && isRecord(current.effective) ? current.effective : null;
  const namespace = response !== null && isRecord(response.namespace) ? response.namespace : null;
  const error = record !== null && isRecord(record.error) ? record.error : null;
  const correlation = isRecord(view.correlation) ? view.correlation : {};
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
            namespace: namespace !== null ? text(namespace.scope_id) || null : null,
          },
    checks: checksOf(view.checks),
    correlation: {
      state: text(correlation.state, 'unknown'),
      label: text(correlation.label, 'Desconocida'),
      effectiveRevision: effective !== null ? text(effective.revision) || null : null,
      effectiveDigest: effective !== null ? text(effective.digest) || null : null,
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
