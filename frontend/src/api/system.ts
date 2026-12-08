import { getJson } from './client';
import type { components } from './generated/schema';
import { isRecord, flag, text } from './narrow';

export type CapabilitiesResponse = components['schemas']['CapabilitiesResponse'];
export type CapabilityItem = components['schemas']['CapabilityItem'];

/** Estados del contexto de ejecución (`aigate.traffic.EXECUTION_TONE`). */
export const EXECUTION_STATES = [
  'VERIFIED',
  'NOT_RUNNING',
  'MISMATCH',
  'UNAVAILABLE',
  'STALE',
  'UNSUPPORTED',
] as const;
export type ExecutionState = (typeof EXECUTION_STATES)[number];

/**
 * Identidad del contexto de ejecución (`GET /execution/status`).
 *
 * El contrato declara esta ruta con `additionalProperties: true`, así que el tipo generado es
 * `{[clave: string]: unknown}`: el tipo de aquí es estrecho y a mano, y solo nombra los campos
 * que la consola representa (`src/aigate/application/services/execution.py:45-90`). Queda
 * registrado en la evidencia de T04 como hueco del contrato.
 */
export interface ExecutionStatusView {
  status: ExecutionState;
  reason: string;
  supported: boolean;
}

/**
 * Estado del helper (`GET /enforcement/status`), estrechado igual que la ejecución.
 *
 * Origen de los campos: proyección `_status`/`_record`/`_response` de
 * `src/aigate/api/routes/enforcement.py:140-201`.
 */
export interface HelperResponseView {
  ok: boolean;
  scopeVerified: boolean;
  kernelConsistent: boolean | null;
  effectiveRevision: string | null;
  errorCode: string | null;
}

export interface HelperStatusView {
  record: {
    at: string | null;
    response: HelperResponseView | null;
    reasonCode: string | null;
  } | null;
  correlationState: string | null;
  applyReady: boolean;
}

export function executionStatusOf(raw: unknown): ExecutionStatusView {
  const view = isRecord(raw) ? raw : {};
  const status = text(view.status);
  return {
    // Un estado fuera del vocabulario cerrado no se interpreta: se declara no disponible.
    status: EXECUTION_STATES.includes(status as ExecutionState)
      ? (status as ExecutionState)
      : 'UNAVAILABLE',
    reason: text(view.reason),
    supported: flag(view.supported),
  };
}

function helperResponseOf(raw: unknown): HelperResponseView | null {
  if (!isRecord(raw)) return null;
  const effective = isRecord(raw.effective) ? raw.effective : null;
  const error = isRecord(raw.error) ? raw.error : null;
  const kernelConsistent = raw.kernel_consistent;
  return {
    ok: flag(raw.ok),
    scopeVerified: flag(raw.scope_verified),
    kernelConsistent: typeof kernelConsistent === 'boolean' ? kernelConsistent : null,
    effectiveRevision: effective === null ? null : text(effective.revision) || null,
    errorCode: error === null ? null : text(error.code) || null,
  };
}

export function helperStatusOf(raw: unknown): HelperStatusView {
  const view = isRecord(raw) ? raw : {};
  const record = isRecord(view.record) ? view.record : null;
  const reason = record !== null && isRecord(record.reason) ? record.reason : null;
  const correlation = isRecord(view.correlation) ? view.correlation : null;
  return {
    record:
      record === null
        ? null
        : {
            at: text(record.at) || null,
            response: helperResponseOf(record.response),
            reasonCode: reason === null ? null : text(reason.code) || null,
          },
    correlationState: correlation === null ? null : text(correlation.state) || null,
    applyReady: flag(view.apply_ready),
  };
}

export function fetchCapabilities(): Promise<CapabilitiesResponse> {
  return getJson<CapabilitiesResponse>('/system/capabilities');
}

export async function fetchExecutionStatus(): Promise<ExecutionStatusView> {
  return executionStatusOf(await getJson<unknown>('/execution/status'));
}

export async function fetchHelperStatus(): Promise<HelperStatusView> {
  return helperStatusOf(await getJson<unknown>('/enforcement/status'));
}
