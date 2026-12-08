/**
 * Vistas tipadas de `POST /api/v1/simulation`.
 *
 * El backend publica un objeto abierto (`SimulationOut`, `additionalProperties`),
 * así que aquí se estrechan los campos que la vista pinta y se conserva lo que
 * declara: identidad del cálculo (`key`), validación, plan del borrador e
 * impacto sobre una fuente concreta. La obsolescencia no se inventa: si el
 * backend incluye `stale_reasons`, se muestra tal cual; además la vista compara
 * la versión del borrador que quedó en la identidad del resultado con la vigente,
 * y eso también lo declara el backend.
 */

import { count, isRecord, text, textList, toIssueList, type RuleIssue } from '../rules/types';

/** Identidad de una referencia (`ref_identity`): qué resolvía al simular. */
export interface SimulationIdentity {
  ref: string;
  version: number | null;
  digest: string | null;
}

/** Identidad del cálculo: si cualquiera de sus partes cambia, el resultado deja de describir el estado. */
export interface SimulationKey {
  source: string | null;
  base: SimulationIdentity;
  candidate: SimulationIdentity;
  model: string | null;
}

export interface PlanConflict {
  ruleId: string;
  action: string;
  obstacles: string[];
  reason: string;
}

/** Aplicabilidad de una regla en el plan (traducible, solo monitorización, innecesaria). */
export interface PlanEntry {
  ruleId: string;
  kind: string;
  action: string;
  scope: string;
  status: string;
  mechanism: string;
  limitations: string[];
  conflicts: PlanConflict[];
  exceptions: string[];
}

export interface PlanBlocker {
  ruleId: string;
  why: string[];
}

export interface PlanSummary {
  translatable: string[];
  monitorOnly: PlanBlocker[];
  notRequired: string[];
  meaning: string;
}

/** Plan del borrador (`assess_revision`): nunca autoriza a aplicar. */
export interface RevisionPlan {
  revision: string | null;
  rules: PlanEntry[];
  summary: PlanSummary;
  excluded: PlanBlocker[];
  installOrder: string[];
  requiresLiveScopeCheck: string[];
  effectiveState: string;
}

export interface ImpactTotals {
  events: number;
  actionChanged: number;
  explanationChanged: number;
  unchanged: number;
}

export interface ImpactExample {
  eventId: string;
  change: string;
  destination: string;
  beforeAction: string;
  beforeRule: string;
  afterAction: string;
  afterRule: string;
}

/** SIMULATE sobre una fuente: decisiones antes → después. */
export interface SimulationImpact {
  mode: string;
  unit: string;
  totals: ImpactTotals;
  transitions: { label: string; total: number }[];
  responsibleRules: { label: string; total: number }[];
  examples: ImpactExample[];
  limitations: string[];
}

export interface SimulationValidation {
  ref: string;
  ok: boolean;
  errors: RuleIssue[];
  warnings: RuleIssue[];
}

/** Resultado completo de la simulación. */
export interface SimulationResult {
  key: SimulationKey;
  at: string;
  plan: RevisionPlan | null;
  impact: SimulationImpact | null;
  validation: SimulationValidation | null;
  /** Limitaciones declaradas por el backend (impacto, o el campo de nivel superior si existe). */
  limitations: string[];
  /** Obsolescencia declarada por el backend; vacío si no la publica. */
  staleReasons: string[];
}

/** Parámetros del formulario de simulación, con los nombres del contrato. */
export interface SimulationOptions {
  /** Referencia base: `head`, `empty` o un `rNNNN`. */
  base: string;
  /** Fuente opcional: sin ella se devuelve el plan sin impacto empírico. */
  sourceId: string | null;
  useModel: boolean;
  manifestAgent: boolean;
}

/** Fuente de tráfico que el servidor declara para simular (de `/sources`). */
export interface SimulationSource {
  id: string;
  label: string;
}

function toIdentity(payload: unknown): SimulationIdentity {
  const body = isRecord(payload) ? payload : {};
  return {
    ref: text(body.ref) ?? 'sin referencia',
    version: count(body.version),
    digest: text(body.digest),
  };
}

function toKey(payload: unknown): SimulationKey {
  const body = isRecord(payload) ? payload : {};
  return {
    source: text(body.source),
    base: toIdentity(body.base),
    candidate: toIdentity(body.candidate),
    model: text(body.model),
  };
}

function toPlanEntry(payload: unknown): PlanEntry | null {
  if (!isRecord(payload)) return null;
  const ruleId = text(payload.rule_id);
  if (!ruleId) return null;
  const conflicts = Array.isArray(payload.conflicts) ? payload.conflicts : [];
  return {
    ruleId,
    kind: text(payload.kind) ?? '',
    action: text(payload.action) ?? '',
    scope: text(payload.scope) ?? '',
    status: text(payload.status) ?? '',
    mechanism: text(payload.mechanism) ?? '',
    limitations: textList(payload.limitations),
    conflicts: conflicts.flatMap((item) => {
      if (!isRecord(item)) return [];
      return [
        {
          ruleId: text(item.rule_id) ?? '',
          action: text(item.action) ?? '',
          obstacles: textList(item.obstacles),
          reason: text(item.reason) ?? '',
        },
      ];
    }),
    exceptions: textList(payload.exceptions),
  };
}

function toBlocker(payload: unknown): PlanBlocker | null {
  if (!isRecord(payload)) return null;
  const ruleId = text(payload.rule_id);
  if (!ruleId) return null;
  return { ruleId, why: textList(payload.why) };
}

function toBlockerList(payload: unknown): PlanBlocker[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((item) => {
    const blocker = toBlocker(item);
    return blocker ? [blocker] : [];
  });
}

function toPlan(payload: unknown): RevisionPlan | null {
  if (!isRecord(payload)) return null;
  const summary = isRecord(payload.summary) ? payload.summary : {};
  const rules = Array.isArray(payload.rules) ? payload.rules : [];
  return {
    revision: text(payload.revision),
    rules: rules.flatMap((item) => {
      const entry = toPlanEntry(item);
      return entry ? [entry] : [];
    }),
    summary: {
      translatable: textList(summary.translatable),
      monitorOnly: toBlockerList(summary.monitor_only),
      notRequired: textList(summary.not_required),
      meaning: text(summary.meaning) ?? '',
    },
    excluded: toBlockerList(payload.excluded),
    installOrder: textList(payload.install_order),
    requiresLiveScopeCheck: textList(payload.requires_live_scope_check),
    effectiveState: text(payload.effective_state) ?? '',
  };
}

function toExamples(payload: unknown): ImpactExample[] {
  if (!isRecord(payload)) return [];
  const groups = [payload.action, payload.explanation];
  const out: ImpactExample[] = [];
  for (const group of groups) {
    if (!Array.isArray(group)) continue;
    for (const item of group) {
      if (!isRecord(item)) continue;
      const eventId = text(item.event_id);
      if (!eventId) continue;
      const before = isRecord(item.before) ? item.before : {};
      const after = isRecord(item.after) ? item.after : {};
      const flow = isRecord(item.flow) ? item.flow : {};
      out.push({
        eventId,
        change: text(item.change) ?? '',
        destination: `${text(flow.resp_h) ?? '?'}${count(flow.resp_p) === null ? '' : `:${String(count(flow.resp_p))}`}`,
        beforeAction: text(before.action) ?? 'sin decisión',
        beforeRule: text(before.rule_id) ?? 'defecto',
        afterAction: text(after.action) ?? 'sin decisión',
        afterRule: text(after.rule_id) ?? 'defecto',
      });
    }
  }
  return out;
}

function toCounterList(payload: unknown): { label: string; total: number }[] {
  if (!isRecord(payload)) return [];
  return Object.entries(payload).flatMap(([label, value]) => {
    const total = count(value);
    return total === null ? [] : [{ label, total }];
  });
}

function toImpact(payload: unknown): SimulationImpact | null {
  if (!isRecord(payload)) return null;
  const totals = isRecord(payload.totals) ? payload.totals : {};
  return {
    mode: text(payload.mode) ?? 'SIMULATE',
    unit: text(payload.unit) ?? '',
    totals: {
      events: count(totals.events) ?? 0,
      actionChanged: count(totals.action_changed) ?? 0,
      explanationChanged: count(totals.explanation_changed) ?? 0,
      unchanged: count(totals.unchanged) ?? 0,
    },
    transitions: toCounterList(payload.transitions),
    responsibleRules: toCounterList(payload.responsible_rules),
    examples: toExamples(payload.examples),
    limitations: textList(payload.limitations),
  };
}

function toValidation(payload: unknown): SimulationValidation | null {
  if (!isRecord(payload)) return null;
  return {
    ref: text(payload.ref) ?? 'draft',
    ok: payload.ok === true,
    errors: toIssueList(payload.errors),
    warnings: toIssueList(payload.warnings),
  };
}

export function toSimulationResult(payload: unknown): SimulationResult {
  const body = isRecord(payload) ? payload : {};
  const impact = toImpact(body.impact);
  const topLevelLimitations = textList(body.limitations);
  return {
    key: toKey(body.key),
    at: text(body.at) ?? '',
    plan: toPlan(body.plan),
    impact,
    validation: toValidation(body.validation),
    limitations: topLevelLimitations.length > 0 ? topLevelLimitations : (impact?.limitations ?? []),
    staleReasons: textList(body.stale_reasons),
  };
}

/**
 * Obsolescencia observable: el resultado lleva la versión del borrador que se
 * simuló (`key.candidate.version`) y la vista conoce la vigente porque también la
 * publica el backend. Si difieren, el resultado ya no describe el borrador.
 *
 * Las razones del backend (`stale_reasons`) se suman sin sustituirse.
 */
export function outdatedReasons(result: SimulationResult, liveDraftVersion: number): string[] {
  const reasons = [...result.staleReasons];
  const simulated = result.key.candidate.version;
  if (simulated !== null && simulated !== liveDraftVersion) {
    reasons.push(`el borrador (v${simulated} → v${liveDraftVersion})`);
  }
  return reasons;
}
