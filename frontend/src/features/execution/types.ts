/**
 * Vistas tipadas del contexto de ejecución (`GET /execution/status`).
 *
 * El backend distingue tres cosas que aquí se pintan por separado: lo que la
 * configuración declara (`agent`), lo que registró el lanzador (`record`) y lo
 * que se observa ahora (`observation`). Sin observación no hay `VERIFIED`, y el
 * frontend no lo deduce: muestra el estado tal cual llega.
 */

export interface AgentView {
  name: string;
  provider: string;
  route: string;
}

/** Backend de ejecución (cgroups v2 en Linux, Job Objects en Windows). */
export interface CgroupView {
  identity: string;
  path: string;
  version: number;
}

/** Namespace de red (Linux) o identificador equivalente declarado por el backend. */
export interface NamespaceView {
  identity: string;
  name: string;
}

export interface ProcessView {
  pid: number | null;
  startTimeTicks: number | null;
}

export interface VerificationView {
  status: string;
  reason: string;
  observedAt: string | null;
}

/** Lo que el lanzador registró cuando arrancó el agente. */
export interface ExecutionRecord {
  executionId: string;
  agent: AgentView | null;
  cgroup: CgroupView | null;
  networkNamespace: NamespaceView | null;
  process: ProcessView | null;
  verification: VerificationView | null;
}

/** Lo observado en este instante, solo lectura y sin privilegios. */
export interface ExecutionObservation {
  status: string;
  reason: string;
  observedAt: string | null;
  cgroupPath: string | null;
  namespace: string | null;
  processes: number;
}

export interface ExecutionView {
  supported: boolean;
  supportReason: string;
  recordPath: string;
  status: string;
  reason: string;
  executionId: string | null;
  agent: AgentView | null;
  record: ExecutionRecord | null;
  observation: ExecutionObservation | null;
  limitations: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function toAgent(payload: unknown): AgentView | null {
  if (!isRecord(payload)) return null;
  const name = text(payload.name);
  if (!name) return null;
  return {
    name,
    provider: text(payload.provider) ?? 'sin proveedor',
    route: text(payload.route) ?? 'sin ruta',
  };
}

function toVerification(payload: unknown): VerificationView | null {
  if (!isRecord(payload)) return null;
  const status = text(payload.status);
  if (!status) return null;
  return {
    status,
    reason: text(payload.reason) ?? 'sin motivo declarado',
    observedAt: text(payload.observed_at),
  };
}

function toExecutionRecord(payload: unknown): ExecutionRecord | null {
  if (!isRecord(payload)) return null;
  const executionId = text(payload.execution_id);
  if (!executionId) return null;
  const cgroup = record(payload.cgroup);
  const namespace = record(payload.network_namespace);
  const process = record(payload.process);
  const cgroupId = text(cgroup.identity);
  const namespaceIdentity = text(namespace.identity);
  return {
    executionId,
    agent: toAgent(payload.agent),
    cgroup: cgroupId
      ? {
          identity: cgroupId,
          path: text(cgroup.path) ?? '',
          version: number(cgroup.version) ?? 0,
        }
      : null,
    networkNamespace: namespaceIdentity
      ? {
          identity: namespaceIdentity,
          name: text(namespace.name) ?? 'sin nombre declarado',
        }
      : null,
    process: isRecord(payload.process)
      ? { pid: number(process.pid), startTimeTicks: number(process.start_time_ticks) }
      : null,
    verification: toVerification(payload.verification),
  };
}

function toObservation(payload: unknown): ExecutionObservation | null {
  if (!isRecord(payload)) return null;
  const status = text(payload.status);
  if (!status) return null;
  return {
    status,
    reason: text(payload.reason) ?? 'sin motivo declarado',
    observedAt: text(payload.observed_at),
    cgroupPath: text(payload.cgroup_path),
    namespace: text(payload.namespace),
    processes: number(payload.processes) ?? 0,
  };
}

function toLimitations(payload: unknown): string[] {
  if (!Array.isArray(payload)) return [];
  const out: string[] = [];
  for (const item of payload) {
    const limitation = text(item);
    if (limitation) out.push(limitation);
  }
  return out;
}

/** `GET /execution/status` normalizado. */
export function toExecutionView(payload: unknown): ExecutionView {
  const body = record(payload);
  return {
    supported: body.supported === true,
    supportReason: text(body.support_reason) ?? 'sin motivo declarado',
    recordPath: text(body.record_path) ?? '',
    status: text(body.status) ?? 'UNKNOWN',
    reason: text(body.reason) ?? 'sin motivo declarado',
    executionId: text(body.execution_id),
    agent: toAgent(body.agent),
    record: toExecutionRecord(body.record),
    observation: toObservation(body.observation),
    limitations: toLimitations(body.limitations),
  };
}
