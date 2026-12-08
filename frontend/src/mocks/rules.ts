/**
 * Simulación del contrato de reglas y revisiones.
 *
 * Las precondiciones del dominio se respetan aquí porque son las que la interfaz
 * debe poder mostrar: `expected_version` produce `409 revision_conflict`, una
 * regla sin selectores exige reconocimiento explícito (`rule_invalid` con
 * `no_selectors`), un `id` de ruta distinto del de cuerpo no se admite, y
 * publicar una revisión nunca aplica nada.
 *
 * La validación es una aproximación honesta del contrato, no una segunda
 * implementación del motor: basta para que la consola reciba los mismos códigos.
 */

import {
  digestOf,
  mockState,
  MockContractError,
  nowIso,
  sortRules,
  type HelperToken,
} from './state';
import { asText, isRecord } from './json';
import type { DraftDto, RevisionDto, RuleDto } from './scenarios';

/** Tipos de regla y acciones que cada tipo admite (`aigate.policy.rules`). */
const KINDS = ['whitelist', 'blacklist', 'deterministic', 'ml'] as const;

const ALLOWED_ACTIONS: Record<string, readonly string[]> = {
  whitelist: ['ALLOW'],
  blacklist: ['BLOCK'],
  deterministic: ['BLOCK', 'ALERT', 'REVIEW'],
  ml: ['ALERT', 'REVIEW'],
};

const ACTIONS = ['ALLOW', 'ALERT', 'BLOCK', 'REVIEW'] as const;
const PROTOCOLS = ['tcp', 'udp', 'icmp'] as const;
const DIRECTIONS = ['outbound', 'inbound', 'internal', 'external'] as const;
const CATEGORIES = ['PROVIDER_API', 'PROVIDER_AUX', 'SAAS_GENERAL', 'UNKNOWN'] as const;
const DEFAULT_PRIORITY = 100;

/** Selectores de flujo admitidos; `ml_score_min` no restringe flujos por sí solo. */
const MATCH_KEYS: Record<string, true> = {
  dst_net: true,
  dst_port: true,
  protocol: true,
  direction: true,
  domain: true,
  category: true,
  ml_score_min: true,
};

const FLOW_KEYS = ['dst_net', 'dst_port', 'protocol', 'direction', 'domain', 'category'] as const;

/** Campos de una regla que la diferencia compara, en el orden del contrato. */
const FIELDS: (keyof RuleDto)[] = [
  'kind',
  'action',
  'priority',
  'enabled',
  'reason',
  'scope',
  'match',
];

const SELECTOR_TABLE = [
  {
    selector: 'scope agent:<nombre>',
    decision: 'condición previa de cualquier regla de agente',
    mechanism: 'E7 verifica en vivo namespace/cgroup del agente y descendientes',
    limitation:
      'historical/declared/external no acreditan pertenencia actual; sin verificación no hay efecto de red',
  },
  {
    selector: 'dst_net (IP/CIDR)',
    decision: 'ALLOW/BLOCK/ALERT/REVIEW',
    mechanism: 'nftables ip/ip6 daddr en la tabla AIGate del namespace',
    limitation: 'una IP compartida afecta a todos sus servicios; no distingue SNI',
  },
  {
    selector: 'domain',
    decision: 'ALLOW/ALERT/BLOCK/REVIEW',
    mechanism: 'resolución previa a la instalación; el filtro instala la IP resuelta',
    limitation: 'rotación de IP y CDN compartidos cambian el alcance real',
  },
  {
    selector: 'ml_score_min',
    decision: 'ALERT/REVIEW',
    mechanism: 'ninguno: el clasificador no se traduce al filtro de red',
    limitation: 'una puntuación estadística nunca decide un bloqueo',
  },
] as const;

export interface DraftOptions {
  /** Versión del borrador que vio el operador; `null` desactiva la protección. */
  expectedVersion: number | null;
  acknowledgeEmptySelector: boolean;
}

export interface DraftMutation {
  draft: DraftDto;
  rule_id: string;
}

function fail(status: number, code: string, message: string, fields?: Record<string, string>) {
  return new MockContractError(status, code, message, fields ? { fields } : {});
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

/** Selectores de flujo declarados; `ml_score_min` no cuenta como restricción. */
function declaresSelectors(match: Record<string, unknown>): boolean {
  return FLOW_KEYS.some((key) => {
    const value = match[key];
    if (Array.isArray(value)) return value.length > 0;
    return value !== undefined && value !== null && value !== '';
  });
}

/**
 * Valida un cuerpo de regla y lo normaliza.
 *
 * Rechaza con `422 rule_invalid` y `fields` por campo, igual que el dominio: la
 * interfaz pinta el campo concreto que el operador debe corregir.
 */
export function checkRulePayload(payload: unknown, acknowledgeEmptySelector: boolean): RuleDto {
  if (!isRecord(payload)) {
    throw fail(422, 'validation_failed', 'El cuerpo de la regla debe ser un objeto JSON.');
  }
  const body = payload;
  const fields: Record<string, string> = {};
  const id = asText(body.id);
  const ruleId = id ?? '';
  if (id === null || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) {
    fields[`${ruleId}.id`] = 'id_invalid: usa letras, números, punto, guion o subrayado';
  }
  const kind = asText(body.kind);
  if (kind === null || !KINDS.some((known) => known === kind)) {
    fields[`${ruleId}.kind`] = `unknown_kind: valores admitidos ${KINDS.join(', ')}`;
  }
  const action = asText(body.action);
  const allowed = kind === null ? undefined : ALLOWED_ACTIONS[kind];
  if (action === null || allowed === undefined || !allowed.includes(action)) {
    fields[`${ruleId}.action`] =
      allowed === undefined
        ? `action_not_allowed: valores admitidos ${ACTIONS.join(', ')}`
        : `action_not_allowed: ${kind} solo admite ${allowed.join(', ')}`;
  }
  const priority = body.priority ?? DEFAULT_PRIORITY;
  if (!isInteger(priority) || priority < 0 || priority > 10_000) {
    fields[`${ruleId}.priority`] = 'priority_invalid: entero entre 0 y 10000';
  }
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
    fields[`${ruleId}.enabled`] = 'enabled_invalid: booleano';
  }
  const scope = asText(body.scope);
  if (scope === null || (scope !== 'any' && !/^agent:[A-Za-z0-9._-]{1,64}$/.test(scope))) {
    fields[`${ruleId}.scope`] = 'scope_invalid: "any" o "agent:<nombre>"';
  }
  const declared = body.match === undefined ? {} : body.match;
  const selectors: Record<string, unknown> = isRecord(declared) ? declared : {};
  if (!isRecord(declared)) {
    fields[`${ruleId}.match`] = 'match_invalid: objeto de selectores';
  } else {
    for (const key of Object.keys(selectors)) {
      if (MATCH_KEYS[key] !== true) {
        fields[`${ruleId}.match.${key}`] = `unknown_field: selector no admitido ${key}`;
      }
    }
    if (!declaresSelectors(selectors) && !acknowledgeEmptySelector) {
      fields[`${ruleId}.match`] =
        'no_selectors: la regla no declara selectores de flujo; reconócelo explícitamente para guardarla';
    }
  }
  if (Object.keys(fields).length > 0) {
    throw fail(
      422,
      'rule_invalid',
      'La regla no cumple el contrato del editor de políticas.',
      fields,
    );
  }
  return {
    id: ruleId,
    kind: kind ?? '',
    action: action ?? '',
    priority: isInteger(priority) ? priority : DEFAULT_PRIORITY,
    enabled: body.enabled !== false,
    reason: typeof body.reason === 'string' ? body.reason : '',
    scope: scope ?? 'any',
    match: { ...selectors },
  };
}

function assertVersion(expectedVersion: number | null): void {
  const state = mockState();
  if (expectedVersion === null) return;
  if (expectedVersion !== state.draft.version) {
    throw new MockContractError(
      409,
      'revision_conflict',
      'Otro escritor cambió el borrador desde que lo leíste: recarga y vuelve a intentarlo.',
      {
        details: {
          expected_version: String(expectedVersion),
          current_version: String(state.draft.version),
        },
      },
    );
  }
}

/** Borrador vigente tal como lo publica el contrato. */
export function draftSnapshot(): DraftDto {
  const draft = mockState().draft;
  return {
    base: draft.base,
    head: draft.head,
    version: draft.version,
    rules: draft.rules.map((rule) => ({ ...rule })),
  };
}

function commitDraft(rules: RuleDto[]): DraftDto {
  const state = mockState();
  state.draft.rules = sortRules(rules);
  state.draft.version += 1;
  return draftSnapshot();
}

function requireRule(ruleId: string): RuleDto {
  const rule = mockState().draft.rules.find((item) => item.id === ruleId);
  if (rule === undefined) {
    throw new MockContractError(404, 'not_found', `No existe la regla ${ruleId} en el borrador.`, {
      details: { id: ruleId },
    });
  }
  return rule;
}

export function createRule(payload: unknown, options: DraftOptions): DraftMutation {
  assertVersion(options.expectedVersion);
  const rule = checkRulePayload(payload, options.acknowledgeEmptySelector);
  const state = mockState();
  if (state.draft.rules.some((item) => item.id === rule.id)) {
    throw fail(422, 'rule_invalid', 'El identificador ya existe en el borrador.', {
      [`${rule.id}.id`]: 'duplicate_id: ya hay una regla con ese identificador',
    });
  }
  return { draft: commitDraft([...state.draft.rules, rule]), rule_id: rule.id };
}

export function updateRule(ruleId: string, payload: unknown, options: DraftOptions): DraftMutation {
  assertVersion(options.expectedVersion);
  if (!isRecord(payload) || asText(payload.id) !== ruleId) {
    throw fail(422, 'rule_invalid', 'El id del cuerpo debe coincidir con el de la ruta.', {
      [`${ruleId}.id`]: 'id_mismatch: el id del cuerpo debe coincidir con la ruta',
    });
  }
  const rule = checkRulePayload(payload, options.acknowledgeEmptySelector);
  requireRule(ruleId);
  const rules = mockState().draft.rules.map((item) => (item.id === ruleId ? rule : item));
  return { draft: commitDraft(rules), rule_id: ruleId };
}

export function deleteRule(ruleId: string, options: DraftOptions): DraftMutation {
  assertVersion(options.expectedVersion);
  requireRule(ruleId);
  const rules = mockState().draft.rules.filter((item) => item.id !== ruleId);
  return { draft: commitDraft(rules), rule_id: ruleId };
}

export function setRuleEnabled(
  ruleId: string,
  enabled: boolean,
  expectedVersion: number | null,
): DraftMutation {
  assertVersion(expectedVersion);
  requireRule(ruleId);
  const rules = mockState().draft.rules.map((item) =>
    item.id === ruleId ? { ...item, enabled } : item,
  );
  return { draft: commitDraft(rules), rule_id: ruleId };
}

export function replaceDraft(rules: unknown[], options: DraftOptions): DraftMutation {
  assertVersion(options.expectedVersion);
  const checked = rules.map((rule) => checkRulePayload(rule, options.acknowledgeEmptySelector));
  return { draft: commitDraft(checked), rule_id: '' };
}

/** Valida un conjunto sin tocar el almacén (`POST /rules/validate`). */
export function validateRuleSet(payload: unknown): Record<string, unknown> {
  const errors: Record<string, unknown>[] = [];
  const items = Array.isArray(payload) ? payload : [];
  if (!Array.isArray(payload)) {
    return {
      ok: false,
      errors: [
        {
          rule_id: null,
          field: 'rules',
          code: 'body_invalid',
          message: 'el cuerpo debe ser una lista de reglas',
        },
      ],
      warnings: [],
    };
  }
  const seen: Record<string, true> = {};
  for (const item of items) {
    try {
      const rule = checkRulePayload(item, false);
      if (seen[rule.id] === true) {
        errors.push({
          rule_id: rule.id,
          field: 'id',
          code: 'duplicate_id',
          message: 'identificador repetido en el conjunto',
        });
      }
      seen[rule.id] = true;
    } catch (error) {
      if (!(error instanceof MockContractError)) throw error;
      for (const [path, detail] of Object.entries(error.fields ?? {})) {
        const [ruleId, ...rest] = path.split('.');
        const [code, ...message] = detail.split(': ');
        errors.push({
          rule_id: ruleId,
          field: rest.join('.'),
          code: code ?? 'invalid',
          message: message.join(': '),
        });
      }
    }
  }
  return { ref: 'draft', ok: errors.length === 0, errors, warnings: [] };
}

function planOf(rules: RuleDto[], revision: string | null): Record<string, unknown> {
  const enabled = sortRules(rules.filter((rule) => rule.enabled));
  const entries = enabled.map((rule) => {
    const limitations: string[] = [];
    if (rule.scope === 'any')
      limitations.push('scope any: sin punto de aplicación en el namespace');
    if (rule.kind === 'ml') limitations.push('depende del clasificador: no se traduce al filtro');
    if (rule.action === 'ALLOW' || rule.action === 'ALERT' || rule.action === 'REVIEW') {
      limitations.push(`acción ${rule.action}: no instala nada en el filtro`);
    }
    const translatable = rule.action === 'BLOCK' && limitations.length === 0;
    return {
      rule_id: rule.id,
      kind: rule.kind,
      action: rule.action,
      scope: rule.scope,
      status: translatable ? 'translatable' : 'monitor_only',
      mechanism: translatable ? 'nftables daddr en la tabla AIGate' : 'ninguno',
      conditions: translatable ? { scope: rule.scope } : null,
      limitations,
      conflicts: [],
      exceptions: [],
    };
  });
  const translatable = entries.filter((entry) => entry.status === 'translatable');
  return {
    revision,
    rules: entries,
    summary: {
      translatable: translatable.map((entry) => entry.rule_id),
      monitor_only: entries
        .filter((entry) => entry.status !== 'translatable')
        .map((entry) => ({ rule_id: entry.rule_id, why: entry.limitations })),
      not_required: [],
      meaning:
        'el plan solo describe qué se instalaría; el ámbito del agente se acredita en vivo antes de aplicar',
    },
    excluded: [],
    install_order: translatable.map((entry) => entry.rule_id),
    requires_live_scope_check: translatable.map((entry) => entry.rule_id),
    effective_state: 'NOT_APPLIED',
  };
}

/** Plan vigente del borrador, con la forma que publica el motor. */
export function draftPlan(): Record<string, unknown> {
  const draft = mockState().draft;
  return planOf(draft.rules, 'draft');
}

export function rulesSchema(): Record<string, unknown> {
  return {
    kinds: [...KINDS],
    actions: [...ACTIONS],
    allowed_actions: Object.fromEntries(
      Object.entries(ALLOWED_ACTIONS).map(([kind, actions]) => [kind, [...actions]]),
    ),
    protocols: [...PROTOCOLS],
    directions: [...DIRECTIONS],
    categories: [...CATEGORIES],
    default_priority: DEFAULT_PRIORITY,
    selector_table: SELECTOR_TABLE.map((row) => ({ ...row })),
    requires_empty_selector_ack: true,
    empty_selector_code: 'no_selectors',
  };
}

function detailOf(revision: RevisionDto): Record<string, unknown> {
  const state = mockState();
  return {
    id: revision.id,
    seq: revision.seq,
    parent: revision.parent,
    created_at: revision.created_at,
    message: revision.message,
    digest: revision.digest,
    plan_digest: revision.plan_digest,
    rules: revision.rules.map((rule) => ({ ...rule })),
    enabled: revision.rules.filter((rule) => rule.enabled).length,
    saved: revision.saved,
    applied: revision.applied,
    is_head: revision.id === state.draft.head,
    created: false,
    effective_state: revision.applied ? 'APPLIED' : 'NOT_APPLIED',
  };
}

function summaryOf(revision: RevisionDto): Record<string, unknown> {
  const state = mockState();
  return {
    id: revision.id,
    parent: revision.parent,
    created_at: revision.created_at,
    message: revision.message,
    rules: revision.rules.length,
    enabled: revision.rules.filter((rule) => rule.enabled).length,
    digest: revision.digest,
    is_head: revision.id === state.draft.head,
    saved: revision.saved,
    applied: revision.applied,
  };
}

export function listRevisions(): Record<string, unknown>[] {
  return mockState().revisions.map(summaryOf);
}

function requireRevision(revisionId: string): RevisionDto {
  const revision = mockState().revisions.find((item) => item.id === revisionId);
  if (revision === undefined) {
    throw new MockContractError(
      409,
      'store_error',
      `La revisión ${revisionId} no existe en este almacén.`,
      { details: { id: revisionId } },
    );
  }
  return revision;
}

export function readRevision(revisionId: string): Record<string, unknown> {
  return { revision: detailOf(requireRevision(revisionId)) };
}

/** Diferencia calculada en backend entre dos revisiones. */
export function diffRevisions(oldRef: string, newRef: string): Record<string, unknown> {
  const before = requireRevision(oldRef);
  const after = requireRevision(newRef);
  const beforeById = new Map(before.rules.map((rule) => [rule.id, rule]));
  const afterById = new Map(after.rules.map((rule) => [rule.id, rule]));
  const added = after.rules.filter((rule) => !beforeById.has(rule.id));
  const removed = before.rules.filter((rule) => !afterById.has(rule.id));
  const changed: Record<string, unknown>[] = [];
  let unchanged = 0;
  for (const rule of after.rules) {
    const previous = beforeById.get(rule.id);
    if (previous === undefined) continue;
    if (JSON.stringify(previous) === JSON.stringify(rule)) {
      unchanged += 1;
      continue;
    }
    const changedFields = FIELDS.filter(
      (key) => JSON.stringify(previous[key]) !== JSON.stringify(rule[key]),
    );
    changed.push({
      rule_id: rule.id,
      fields: changedFields,
      before: { ...previous },
      after: { ...rule },
    });
  }
  return {
    from: before.id,
    to: after.id,
    added: added.map((rule) => ({ ...rule })),
    removed: removed.map((rule) => ({ ...rule })),
    changed,
    unchanged,
  };
}

/** Publica el borrador como revisión. Guardar nunca aplica nada. */
export function saveDraft(
  message: string,
  expectedVersion: number | null,
): Record<string, unknown> {
  assertVersion(expectedVersion);
  const state = mockState();
  const digest = digestOf(state.draft.rules);
  const head =
    state.draft.head === null
      ? undefined
      : state.revisions.find((revision) => revision.id === state.draft.head);
  if (head !== undefined && head.digest === digest) {
    return { revision: detailOf(head), created: false };
  }
  const seq = state.sequence;
  const revision: RevisionDto = {
    id: `r${String(seq).padStart(4, '0')}`,
    seq,
    parent: head?.id ?? null,
    message: message.trim() === '' ? 'borrador publicado sin mensaje' : message,
    created_at: nowIso(),
    digest,
    plan_digest: digestOf(planOf(state.draft.rules, 'draft')),
    rules: state.draft.rules.map((rule) => ({ ...rule })),
    saved: true,
    applied: false,
  };
  state.sequence += 1;
  state.revisions.unshift(revision);
  state.draft.head = revision.id;
  state.draft.base = revision.id;
  return { revision: detailOf(revision), created: true };
}

/** Restaura una revisión sustituyendo el borrador; tampoco aplica nada. */
export function restoreRevision(
  revisionId: string,
  message: string,
  expectedVersion: number | null,
): Record<string, unknown> {
  assertVersion(expectedVersion);
  const revision = requireRevision(revisionId);
  const state = mockState();
  state.draft.rules = sortRules(revision.rules.map((rule) => ({ ...rule })));
  state.draft.base = revision.id;
  state.draft.version += 1;
  const detail = detailOf(revision);
  return {
    revision: {
      ...detail,
      message: message.trim() === '' ? revision.message : message,
      restored_from: revision.id,
      created: true,
    },
  };
}

/** Token del estado efectivo tras aplicar una revisión (lo usa el journal). */
export function tokenForRevision(revisionId: string): HelperToken {
  const revision = requireRevision(revisionId);
  return {
    epoch: 1,
    generation: mockState().token.generation,
    revision: revision.id,
    digest: revision.digest,
    plan: revision.plan_digest,
  };
}
