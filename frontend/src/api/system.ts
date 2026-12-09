import { getJson, ensureSession } from './client';
import type { components } from './generated/schema';
import { flag, isRecord, numberOf, text } from './narrow';

export type CapabilitiesResponse = components['schemas']['CapabilitiesResponse'];
export type CapabilityItem = components['schemas']['CapabilityItem'];
export type HealthResponse = components['schemas']['HealthResponse'];
export type CapabilityState = CapabilityItem['state'];

/**
 * Los cinco estados del mandato (`aigate.application.capabilities.CAPABILITY_STATES`), en el orden
 * en que se publican. La consola los representa tal cual: el estado lo decide el backend, aquí no
 * se agrupa ni se reinterpreta.
 */
export const CAPABILITY_STATES: readonly CapabilityState[] = [
  'implemented',
  'available',
  'unavailable',
  'unsupported',
  'unvalidated',
];

/**
 * Sesión local **en uso** por la consola (`GET /session`).
 *
 * Devuelve solo el nombre de la cookie y el de la cabecera del testigo: el testigo en sí sale de
 * `client.ts` y no se publica en ninguna superficie (es la credencial de las mutaciones). Se lee
 * con `ensureSession` para que lo que la vista declara sea exactamente la sesión que usará la
 * próxima mutación, y no una sesión paralela emitida para pintar.
 */
export interface SessionView {
  readonly cookie: string;
  readonly header: string;
}

export async function fetchSession(): Promise<SessionView> {
  const session = await ensureSession();
  return { cookie: session.cookie, header: session.header };
}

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
  /** Registro del lanzamiento y última observación; `null` cuando no hay ejecución. */
  record: {
    readonly agent: string | null;
    readonly executionId: string | null;
    readonly cgroupPath: string | null;
    readonly namespaceName: string | null;
    readonly namespaceIdentity: string | null;
    readonly pid: number | null;
    readonly startTimeTicks: number | null;
    readonly recordedStatus: string | null;
    readonly recordedAt: string | null;
  } | null;
  observation: {
    readonly processes: number | null;
    readonly observedAt: string | null;
  } | null;
}

function executionRecordOf(value: unknown): ExecutionStatusView['record'] {
  if (!isRecord(value)) return null;
  const process = isRecord(value.process) ? value.process : {};
  const cgroup = isRecord(value.cgroup) ? value.cgroup : {};
  const namespace = isRecord(value.network_namespace) ? value.network_namespace : {};
  const verification = isRecord(value.verification) ? value.verification : {};
  const agent = isRecord(value.agent) ? value.agent : {};
  return {
    agent: text(agent.name) || null,
    executionId: text(value.execution_id) || null,
    cgroupPath: text(cgroup.path) || null,
    namespaceName: text(namespace.name) || null,
    namespaceIdentity: text(namespace.identity) || null,
    pid: numberOf(process.pid),
    startTimeTicks: numberOf(process.start_time_ticks),
    recordedStatus: text(verification.status) || null,
    recordedAt: text(verification.observed_at) || null,
  };
}

function executionObservationOf(value: unknown): ExecutionStatusView['observation'] {
  if (!isRecord(value)) return null;
  return { processes: numberOf(value.processes), observedAt: text(value.observed_at) || null };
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
    record: executionRecordOf(view.record),
    observation: executionObservationOf(view.observation),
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

/** Identidad y vitalidad de la instancia (`GET /system/health`): nunca toca el helper. */
export function fetchHealth(): Promise<HealthResponse> {
  return getJson<HealthResponse>('/system/health');
}

export async function fetchExecutionStatus(): Promise<ExecutionStatusView> {
  return executionStatusOf(await getJson<unknown>('/execution/status'));
}

export async function fetchHelperStatus(): Promise<HelperStatusView> {
  return helperStatusOf(await getJson<unknown>('/enforcement/status'));
}
