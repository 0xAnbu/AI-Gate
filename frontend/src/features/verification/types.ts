/**
 * Vistas tipadas de verificación y evidencia (`/verification`).
 *
 * El backend decide los veredictos: distingue bloqueo verificado, excepción
 * verificada e inconcluso. Aquí solo se estrechan sus campos; una respuesta
 * `201` nunca se convierte en «la política funciona», porque el veredicto es
 * parte del cuerpo y puede ser «no verificado».
 */

/** Un veredicto por puerto, tal como lo calculó el backend. */
export interface EvidenceVerdict {
  port: string;
  /** `block`, `exception`, `reachable`, `external_control`. */
  kind: string;
  /** Texto del veredicto publicado por el backend («bloqueo verificado», …). */
  verdict: string;
  verified: boolean;
  ruleId: string | null;
  /** Qué faltó para verificar; vacío cuando el veredicto es positivo. */
  missing: string[];
}

export interface EvidenceEndpoints {
  host: string;
  allowedPort: number | null;
  blockedPort: number | null;
}

/** Evidencia registrada por una verificación independiente. */
export interface EvidenceSummary {
  id: string;
  createdAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  agent: string | null;
  process: string | null;
  namespace: string | null;
  helperVersion: string | null;
  helperError: string | null;
  /** La revisión efectiva no cambió durante las sondas. */
  stable: boolean;
  kernelConsistent: boolean;
  correlationState: string;
  correlationLabel: string;
  /** Revisión efectiva correlacionada, si la hubo. */
  revision: string | null;
  note: string | null;
  endpoints: EvidenceEndpoints | null;
  verdicts: EvidenceVerdict[];
}

/** Evidencia con su vigencia: `current` lo declara el backend, no se recalcula. */
export interface EvidenceEntry {
  evidence: EvidenceSummary;
  current: boolean;
}

/** `GET /verification/evidence`: evidencias y el instante del estado de referencia. */
export interface EvidenceCollection {
  evidences: EvidenceEntry[];
  statusAt: string | null;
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

function toStringList(payload: unknown): string[] {
  if (!Array.isArray(payload)) return [];
  const out: string[] = [];
  for (const item of payload) {
    const value = text(item);
    if (value) out.push(value);
  }
  return out;
}

function toVerdict(payload: unknown): EvidenceVerdict | null {
  if (!isRecord(payload)) return null;
  const port = text(payload.port);
  const verdict = text(payload.verdict);
  if (!port || !verdict) return null;
  return {
    port,
    kind: text(payload.kind) ?? 'unknown',
    verdict,
    verified: payload.verified === true,
    ruleId: text(payload.rule_id),
    missing: toStringList(payload.missing),
  };
}

function toVerdicts(payload: unknown): EvidenceVerdict[] {
  if (!Array.isArray(payload)) return [];
  const out: EvidenceVerdict[] = [];
  for (const item of payload) {
    const verdict = toVerdict(item);
    if (verdict) out.push(verdict);
  }
  return out;
}

function toEndpoints(payload: unknown): EvidenceEndpoints | null {
  if (!isRecord(payload)) return null;
  const host = text(payload.host);
  if (!host) return null;
  return {
    host,
    allowedPort: number(payload.allowed_port),
    blockedPort: number(payload.blocked_port),
  };
}

/** Evidencia normalizada; sin `id` ni instantes no es una evidencia registrada. */
export function toEvidence(payload: unknown): EvidenceSummary | null {
  if (!isRecord(payload)) return null;
  const id = text(payload.id);
  if (!id) return null;
  const correlation = record(payload.correlation);
  const effective = record(payload.effective);
  return {
    id,
    createdAt: text(payload.created_at),
    startedAt: text(payload.started_at),
    finishedAt: text(payload.finished_at),
    agent: text(payload.agent),
    process: text(payload.process),
    namespace: text(payload.namespace),
    helperVersion: text(payload.helper_version),
    helperError: text(payload.helper_error),
    stable: payload.stable === true,
    kernelConsistent: payload.kernel_consistent === true,
    correlationState: text(correlation.state) ?? 'unknown',
    correlationLabel: text(correlation.label) ?? 'sin correlación declarada',
    revision: text(effective.revision),
    note: text(payload.note),
    endpoints: toEndpoints(payload.endpoints),
    verdicts: toVerdicts(payload.verdicts),
  };
}

/** `POST /verification` normalizado (`{ evidence }`). */
export function toEvidenceResponse(payload: unknown): EvidenceSummary | null {
  const body = record(payload);
  return toEvidence(body.evidence);
}

/** `GET /verification/evidence` normalizado. */
export function toEvidenceCollection(payload: unknown): EvidenceCollection {
  const body = record(payload);
  const evidences: EvidenceEntry[] = [];
  if (Array.isArray(body.evidences)) {
    for (const item of body.evidences) {
      if (!isRecord(item)) continue;
      const evidence = toEvidence(item.evidence);
      if (!evidence) continue;
      evidences.push({ evidence, current: item.current === true });
    }
  }
  return { evidences, statusAt: text(body.status_at) };
}
