/**
 * Vistas tipadas de tráfico.
 *
 * El motor publica las decisiones como objetos abiertos (`MonitorOut.decisions`
 * es `dict[str, Any]`), así que aquí no se declara una segunda copia del
 * contrato de dominio: se **estrechan** los campos que la interfaz pinta, con
 * valores por defecto explícitos cuando la evidencia falta. Lo que el backend no
 * afirma no se inventa: queda como «sin evidencia» y se ve como tal.
 */

/** Fuente publicada por `GET /api/v1/sources`. */
export interface TrafficSource {
  id: string;
  kind: string;
  label: string;
  detail: string;
}

/** Una decisión del motor, en la forma que necesitan tabla y detalle. */
export interface TrafficDecision {
  eventId: string;
  /** Marca temporal del evento; `null` cuando la evidencia no la trae. */
  ts: number | null;
  endpoint: string;
  protocol: string;
  direction: string;
  category: string;
  action: string;
  basis: string;
  ruleId: string | null;
  reason: string;
  scopeAgent: string | null;
  scopeProvenance: string;
  mlStatus: string;
}

/** Recuento agregado por el backend (`MonitorOut.counts`). */
export interface CategoryCount {
  category: string;
  total: number;
}

/** Valores filtrables que calcula el backend (`MonitorOut.facets`). */
export interface TrafficFacet {
  dimension: string;
  values: string[];
}

/** Resultado completo de una monitorización. */
export interface MonitorResult {
  decisions: TrafficDecision[];
  counts: CategoryCount[];
  facets: TrafficFacet[];
  notes: string[];
  sourceFingerprint: string;
  refLabel: string;
  refDigest: string | null;
  provenanceKind: string | null;
}

/** Distinción de clasificación resuelta por el backend. */
export interface EvidenceClass {
  label: string;
  basis: string;
}

/** `GET /api/v1/traffic/evidence` ya normalizado. */
export interface EvidenceReport {
  eventId: string;
  classes: EvidenceClass[];
}

/** Fotograma de reproducción; el backend decide qué es visible. */
export interface ReplayView {
  position: number;
  duration: number;
  untimed: number;
  done: boolean;
  revealed: TrafficDecision[];
  total: number;
}

const ABSENT = 'sin evidencia';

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

/** Lista de fuentes publicadas; una entrada malformada se descarta, no se adivina. */
export function toSourceList(payload: unknown): TrafficSource[] {
  if (!Array.isArray(payload)) return [];
  const out: TrafficSource[] = [];
  for (const item of payload) {
    const source = toSource(item);
    if (source) out.push(source);
  }
  return out;
}

export function toSource(payload: unknown): TrafficSource | null {
  if (!isRecord(payload)) return null;
  const id = text(payload.id);
  const kind = text(payload.kind);
  const label = text(payload.label);
  if (!id || !kind || !label) return null;
  return { id, kind, label, detail: text(payload.detail) ?? '' };
}

export function toDecision(payload: unknown): TrafficDecision | null {
  if (!isRecord(payload)) return null;
  const eventId = text(payload.event_id);
  if (!eventId) return null;
  const flow = record(payload.flow);
  const observed = record(payload.observed);
  const scope = record(payload.scope);
  const ml = record(payload.ml);
  return {
    eventId,
    ts: number(payload.ts),
    endpoint: describeEndpoint(flow),
    protocol: text(flow.proto) ?? 'sin dato',
    direction: text(flow.direction) ?? 'sin dato',
    category: text(observed.category) ?? ABSENT,
    action: text(payload.action) ?? 'sin decisión',
    basis: text(payload.basis) ?? 'sin base',
    ruleId: text(payload.rule_id),
    reason: text(payload.reason) ?? '',
    scopeAgent: text(scope.agent),
    scopeProvenance: text(scope.provenance) ?? 'unknown',
    mlStatus: text(ml.status) ?? 'disabled',
  };
}

/** `origen:puerto → destino:puerto`, con «?» donde falta el dato. */
function describeEndpoint(flow: Record<string, unknown>): string {
  const originHost = text(flow.orig_h) ?? '?';
  const originPort = number(flow.orig_p);
  const respHost = text(flow.resp_h) ?? '?';
  const respPort = number(flow.resp_p);
  const origin = originPort === null ? originHost : `${originHost}:${originPort}`;
  const destination = respPort === null ? respHost : `${respHost}:${respPort}`;
  return `${origin} → ${destination}`;
}

export function toMonitorResult(payload: unknown): MonitorResult {
  const body = record(payload);
  const key = record(body.key);
  const provenance = record(body.provenance);
  const decisions = toDecisionList(body.decisions);
  return {
    decisions,
    counts: toCounts(body.counts),
    facets: toFacets(body.facets),
    notes: toStringList(body.notes),
    sourceFingerprint: text(key.source) ?? 'sin huella',
    refLabel: text(record(key.ref).ref) ?? 'sin referencia',
    refDigest: text(record(key.ref).digest),
    provenanceKind: text(provenance.kind),
  };
}

export function toDecisionList(payload: unknown): TrafficDecision[] {
  if (!Array.isArray(payload)) return [];
  const out: TrafficDecision[] = [];
  for (const item of payload) {
    const decision = toDecision(item);
    if (decision) out.push(decision);
  }
  return out;
}

/** Recuentos tal como los agregó el backend, sin recalcular nada aquí. */
export function toCounts(payload: unknown): CategoryCount[] {
  if (!isRecord(payload)) return [];
  return Object.entries(payload).flatMap(([category, total]) => {
    const value = number(total);
    return value === null ? [] : [{ category, total: value }];
  });
}

export function toFacets(payload: unknown): TrafficFacet[] {
  if (!isRecord(payload)) return [];
  return Object.entries(payload).map(([dimension, values]) => ({
    dimension,
    values: toStringList(values),
  }));
}

function toStringList(payload: unknown): string[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((item) => {
    const value = text(item);
    return value === null ? [] : [value];
  });
}

export function toEvidenceReport(payload: unknown): EvidenceReport {
  const body = record(payload);
  const raw = Array.isArray(body.classes) ? body.classes : [];
  const classes: EvidenceClass[] = [];
  for (const item of raw) {
    const entry = record(item);
    const label = text(entry.class);
    if (!label) continue;
    classes.push({ label, basis: text(entry.basis) ?? '' });
  }
  return { eventId: text(body.event_id) ?? '', classes };
}

export function toReplayView(payload: unknown): ReplayView {
  const body = record(payload);
  const frame = record(body.frame);
  return {
    position: number(body.position) ?? number(frame.start) ?? 0,
    duration: number(frame.duration) ?? 0,
    untimed: number(frame.untimed) ?? 0,
    done: frame.done === true,
    revealed: toDecisionList(frame.revealed),
    total: toDecisionList(body.visible).length,
  };
}
