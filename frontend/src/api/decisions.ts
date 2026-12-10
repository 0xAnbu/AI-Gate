import { counts, flag, isRecord, numberOf, text } from './narrow';

/**
 * Estructuras de decisión que publica MONITOR.
 *
 * El contrato las declara `additionalProperties: true` (`MonitorOut.decisions`) porque son
 * estructuras del motor de políticas y espejarlas en el esquema sería una segunda definición del dominio.
 * Aquí se leen **una sola vez** con este analizador: nada del resto de la consola vuelve a
 * hurgar en `unknown`. Un evento que no trae lo mínimo (`event_id`, `action`) no se inventa: se
 * cuenta como descartado y la vista lo declara.
 */

export interface Flow {
  readonly origHost: string | null;
  readonly origPort: number | null;
  readonly respHost: string | null;
  readonly respPort: number | null;
  readonly proto: string | null;
  readonly direction: string | null;
  readonly sessionId: string | null;
  readonly flowIndex: number | null;
  readonly uid: string | null;
}

export interface Observed {
  readonly sni: string | null;
  readonly httpHost: string | null;
  readonly domain: string | null;
  readonly domainConflict: boolean;
  readonly service: readonly string[];
  readonly category: string | null;
}

export interface Scope {
  readonly agent: string | null;
  readonly provenance: string;
  readonly evidence: string;
  readonly creditsCurrentMembership: boolean;
}

export interface Ml {
  readonly status: string;
  readonly reason: string | null;
  readonly score: number | null;
  readonly predictedClass: number | null;
  readonly modelThreshold: number | null;
  readonly modelVersion: string | null;
}

/**
 * Probabilidad informativa del clasificador Random Forest para una fila (`ml_probability`).
 *
 * No decide nada: es la estimación que la consola pinta en la columna «Prob. IA (ML)». `state`
 * distingue las razones por las que no hay número (`absent`, `incompatible`, `no_features`,
 * `invalid_input`, `disabled`), y `reason` es el motivo que publica el motor para el `N/D`.
 */
export interface MlProbability {
  readonly probability: number | null;
  readonly state: string;
  readonly reason: string;
}

export interface Enforcement {
  readonly state: string;
  readonly networkEffect: boolean;
  readonly translatable: boolean;
  readonly meaning: string;
  readonly impediments: readonly string[];
}

export interface Overridden {
  readonly ruleId: string;
  readonly kind: string;
  readonly action: string;
  readonly priority: number | null;
  readonly lostTo: string;
}

export interface MissingEvidence {
  readonly ruleId: string;
  readonly fields: readonly string[];
  readonly changesAction: boolean;
  readonly requiresReview: boolean;
}

export interface WouldBe {
  readonly action: string;
  readonly ruleId: string | null;
}

export interface TraceStep {
  readonly ruleId: string;
  readonly kind: string;
  readonly action: string;
  readonly result: string;
  readonly missing: readonly string[];
  readonly detail: string;
}

export interface Decision {
  readonly eventId: string;
  readonly origin: { readonly kind: string; readonly source: string; readonly historical: boolean };
  readonly ts: number | null;
  readonly flow: Flow;
  readonly observed: Observed;
  readonly scope: Scope;
  readonly ml: Ml;
  /** Probabilidad informativa del bundle fijo del servidor; `ml` es la evidencia de las reglas. */
  readonly mlProbability: MlProbability;
  readonly revision: string | null;
  readonly action: string;
  readonly basis: string;
  readonly ruleId: string | null;
  readonly reason: string;
  readonly wouldBe: WouldBe | null;
  readonly overridden: readonly Overridden[];
  readonly missingEvidence: readonly MissingEvidence[];
  readonly enforcement: Enforcement;
  readonly trace: readonly TraceStep[];
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function nullableText(value: unknown): string | null {
  const value_ = text(value);
  return value_ === '' ? null : value_;
}

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function flowOf(raw: unknown): Flow {
  const flow = record(raw);
  return {
    origHost: nullableText(flow.orig_h),
    origPort: numberOf(flow.orig_p),
    respHost: nullableText(flow.resp_h),
    respPort: numberOf(flow.resp_p),
    proto: nullableText(flow.proto),
    direction: nullableText(flow.direction),
    sessionId: nullableText(flow.session_id),
    flowIndex: numberOf(flow.flow_index),
    uid: nullableText(flow.uid),
  };
}

function observedOf(raw: unknown): Observed {
  const observed = record(raw);
  return {
    sni: nullableText(observed.sni),
    httpHost: nullableText(observed.http_host),
    domain: nullableText(observed.domain),
    domainConflict: flag(observed.domain_conflict),
    service: strings(observed.service),
    category: nullableText(observed.category),
  };
}

function scopeOf(raw: unknown): Scope {
  const scope = record(raw);
  return {
    agent: nullableText(scope.agent),
    provenance: text(scope.provenance, 'sin procedencia'),
    evidence: text(scope.evidence),
    creditsCurrentMembership: flag(scope.credits_current_membership),
  };
}

function mlOf(raw: unknown): Ml {
  const ml = record(raw);
  return {
    status: text(ml.status, 'desconocido'),
    reason: nullableText(ml.reason),
    score: numberOf(ml.score),
    predictedClass: numberOf(ml.predicted_class),
    modelThreshold: numberOf(ml.model_threshold),
    modelVersion: nullableText(ml.model_version),
  };
}

/**
 * Lo que la consola publica cuando la fila no trae probabilidad: el mismo valor que usa el motor
 * (`api.NO_PROBABILITY`), para no inventar un cero que parezca medición.
 */
const NO_PROBABILITY: MlProbability = {
  probability: null,
  state: 'no_features',
  reason: 'sin puntuación para este evento',
};

/** `ml_probability` de una fila: número y motivo tal como los publica el motor. */
export function probabilityOf(raw: unknown): MlProbability {
  if (!isRecord(raw)) return NO_PROBABILITY;
  return {
    probability: numberOf(raw.probability),
    state: text(raw.state, 'desconocido'),
    reason: text(raw.reason),
  };
}

/**
 * Resumen de la probabilidad informativa que acompaña a la respuesta de MONITOR y de SIMULATE.
 *
 * Es el agregado del cálculo —modelo, estados contados y motivos—; el mapa por evento no viaja,
 * porque cada fila lleva ya el suyo. `null` cuando la respuesta no publica resumen (SIMULATE sin
 * fuente de datos, o un servidor anterior al campo).
 */
export interface MlProbabilitySummary {
  readonly model: string | null;
  readonly states: Readonly<Record<string, number>>;
  readonly reasons: readonly string[];
  readonly modelVersions: readonly string[];
}

export function probabilitySummaryOf(raw: unknown): MlProbabilitySummary | null {
  if (!isRecord(raw)) return null;
  return {
    model: nullableText(raw.model),
    states: counts(raw.states),
    reasons: strings(raw.reasons),
    modelVersions: strings(raw.model_versions),
  };
}

function enforcementOf(raw: unknown): Enforcement {
  const enforcement = record(raw);
  return {
    state: text(enforcement.state, 'desconocido'),
    networkEffect: flag(enforcement.network_effect),
    translatable: flag(enforcement.translatable),
    meaning: text(enforcement.meaning),
    impediments: strings(enforcement.impediments),
  };
}

function traceOf(raw: unknown): TraceStep[] {
  return list(raw).flatMap((item) => {
    const step = record(item);
    const ruleId = text(step.rule_id);
    if (ruleId === '') return [];
    return [
      {
        ruleId,
        kind: text(step.kind),
        action: text(step.action),
        result: text(step.result),
        missing: strings(step.missing),
        detail: text(step.detail),
      },
    ];
  });
}

/** Una decisión del motor, o `null` si no trae la identidad mínima (`event_id` y `action`). */
export function decisionOf(raw: unknown): Decision | null {
  const view = record(raw);
  const eventId = text(view.event_id);
  const action = text(view.action);
  if (eventId === '' || action === '') return null;
  const origin = record(view.origin);
  const wouldBe = record(view.would_be);
  return {
    eventId,
    origin: {
      kind: text(origin.kind),
      source: text(origin.source),
      historical: flag(origin.historical),
    },
    ts: numberOf(view.ts),
    flow: flowOf(view.flow),
    observed: observedOf(view.observed),
    scope: scopeOf(view.scope),
    ml: mlOf(view.ml),
    mlProbability: probabilityOf(view.ml_probability),
    revision: nullableText(view.revision),
    action,
    basis: text(view.basis),
    ruleId: nullableText(view.rule_id),
    reason: text(view.reason),
    wouldBe:
      Object.keys(wouldBe).length === 0
        ? null
        : { action: text(wouldBe.action), ruleId: nullableText(wouldBe.rule_id) },
    overridden: list(view.overridden).flatMap((item) => {
      const entry = record(item);
      const ruleId = text(entry.rule_id);
      if (ruleId === '') return [];
      return [
        {
          ruleId,
          kind: text(entry.kind),
          action: text(entry.action),
          priority: numberOf(entry.priority),
          lostTo: text(entry.lost_to),
        },
      ];
    }),
    missingEvidence: list(view.missing_evidence).flatMap((item) => {
      const entry = record(item);
      const ruleId = text(entry.rule_id);
      if (ruleId === '') return [];
      return [
        {
          ruleId,
          fields: strings(entry.fields),
          changesAction: flag(entry.changes_action),
          requiresReview: flag(entry.requires_review),
        },
      ];
    }),
    enforcement: enforcementOf(view.enforcement),
    trace: traceOf(view.trace),
  };
}

/** Decisiones leídas y descartes contados: un evento ilegible no se pinta como si existiera. */
export interface DecodedDecisions {
  readonly decisions: readonly Decision[];
  readonly rejected: number;
}

export function decodeDecisions(raw: readonly unknown[]): DecodedDecisions {
  const decisions: Decision[] = [];
  let rejected = 0;
  for (const item of raw) {
    const decision = decisionOf(item);
    if (decision === null) rejected += 1;
    else decisions.push(decision);
  }
  return { decisions, rejected };
}

/** Recuentos de decisión que publica el motor (`actions` fuera del esquema, `counts` dentro). */
export function actionCounts(value: unknown, fallback: unknown): Record<string, number> {
  const direct = counts(value);
  return Object.keys(direct).length > 0 ? direct : counts(fallback);
}
