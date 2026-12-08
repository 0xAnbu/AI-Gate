import { getJson, postJson, requestJson } from './client';
import type { components } from './generated/schema';
import { isRecord, numberOf, text } from './narrow';

export type DraftOut = components['schemas']['DraftOut'];
export type RevisionOut = components['schemas']['RevisionOut'];
export type ValidationOut = components['schemas']['ValidationOut'];
export type IssueOut = components['schemas']['IssueOut'];
export type MutationOut = components['schemas']['MutationOut'];

/** Regla del borrador: el contrato la publica sin esquema, así que se estrecha aquí. */
export interface Rule {
  readonly id: string;
  readonly kind: string;
  readonly action: string;
  readonly scope: string;
  readonly priority: number;
  readonly enabled: boolean;
  readonly reason: string;
  /** Selectores por dimensión; `[]` dentro de una lista significa «sin restricción». */
  readonly match: Readonly<Record<string, readonly (string | number)[]>>;
}

/** Borrador vigente con lo que la consola necesita para decidir si hay cambios pendientes. */
export interface Draft {
  readonly version: number;
  readonly head: string | null;
  readonly base: string | null;
  readonly rules: readonly Rule[];
}

function matchOf(raw: unknown): Record<string, (string | number)[]> {
  if (!isRecord(raw)) return {};
  const match: Record<string, (string | number)[]> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!Array.isArray(value)) continue;
    match[key] = value.flatMap((item) =>
      typeof item === 'string' || typeof item === 'number' ? [item] : [],
    );
  }
  return match;
}

/** Una regla del borrador, o `null` si el contrato no publicó su identificador. */
export function ruleOf(raw: unknown): Rule | null {
  const view = isRecord(raw) ? raw : {};
  const id = text(view.id);
  if (id === '') return null;
  return {
    id,
    kind: text(view.kind),
    action: text(view.action),
    scope: text(view.scope),
    priority: numberOf(view.priority) ?? 0,
    enabled: view.enabled !== false,
    reason: text(view.reason),
    match: matchOf(view.match),
  };
}

export function draftOf(raw: DraftOut): Draft {
  const view: unknown = raw;
  const head = text(isRecord(view) ? view.head : undefined);
  const base = text(isRecord(view) ? view.base : undefined);
  return {
    version: raw.version,
    head: head === '' ? null : head,
    base: base === '' ? null : base,
    rules: (Array.isArray(raw.rules) ? raw.rules : []).flatMap((rule) => {
      const parsed = ruleOf(rule);
      return parsed === null ? [] : [parsed];
    }),
  };
}

/** Una revisión publicada (`GET /revisions`). */
export interface Revision {
  readonly id: string;
  readonly parent: string | null;
  readonly createdAt: string;
  readonly message: string;
  readonly rules: number;
  readonly enabled: number;
  readonly digest: string;
  readonly restoredFrom: string | null;
  readonly isHead: boolean;
}

function revisionOf(raw: unknown): Revision | null {
  const view = isRecord(raw) ? raw : {};
  const id = text(view.id);
  if (id === '') return null;
  return {
    id,
    parent: text(view.parent) || null,
    createdAt: text(view.created_at),
    message: text(view.message),
    rules: numberOf(view.rules) ?? 0,
    enabled: numberOf(view.enabled) ?? 0,
    digest: text(view.digest),
    restoredFrom: text(view.restored_from) || null,
    isHead: view.is_head === true,
  };
}

/** Diferencia entre dos referencias del almacén (`GET /revisions/diff`). */
export interface Diff {
  readonly from: string;
  readonly to: string;
  readonly added: readonly Rule[];
  readonly removed: readonly Rule[];
  readonly changed: readonly { readonly ruleId: string; readonly fields: readonly string[] }[];
}

/** Esquema que ofrece el editor (`GET /rules/schema`): nada de listas fijas en el cliente. */
export interface RulesSchema {
  readonly kinds: readonly string[];
  readonly actions: readonly string[];
  readonly allowedActions: Readonly<Record<string, readonly string[]>>;
  readonly protocols: readonly string[];
  readonly directions: readonly string[];
  readonly categories: readonly string[];
  readonly defaultPriority: number;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function allowedActionsOf(value: unknown): Record<string, string[]> {
  if (!isRecord(value)) return {};
  const allowed: Record<string, string[]> = {};
  for (const [kind, actions] of Object.entries(value)) allowed[kind] = stringList(actions);
  return allowed;
}

export async function fetchDraft(): Promise<Draft> {
  return draftOf(await getJson<DraftOut>('/rules/draft'));
}

export async function fetchRulesSchema(): Promise<RulesSchema> {
  const raw = await getJson<Record<string, unknown>>('/rules/schema');
  return {
    kinds: stringList(raw.kinds),
    actions: stringList(raw.actions),
    allowedActions: allowedActionsOf(raw.allowed_actions),
    protocols: stringList(raw.protocols),
    directions: stringList(raw.directions),
    categories: stringList(raw.categories),
    defaultPriority: numberOf(raw.default_priority) ?? 100,
  };
}

export async function fetchRevisions(): Promise<readonly Revision[]> {
  const raw = await getJson<unknown[]>('/revisions');
  return raw.flatMap((item) => {
    const revision = revisionOf(item);
    return revision === null ? [] : [revision];
  });
}

/** Informe de validación con las listas siempre presentes (el esquema las declara opcionales). */
export interface Validation {
  readonly ok: boolean;
  readonly errors: readonly IssueOut[];
  readonly warnings: readonly IssueOut[];
}

/** Validación de un conjunto de reglas sin tocar el almacén (`POST /rules/validate`). */
export async function validateRules(rules: readonly Rule[]): Promise<Validation> {
  const raw = await postJson<ValidationOut>('/rules/validate', rules);
  return {
    ok: raw.ok,
    errors: Array.isArray(raw.errors) ? raw.errors : [],
    warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
  };
}

export async function fetchDiff(oldRef: string, newRef: string): Promise<Diff> {
  const raw = await getJson<Record<string, unknown>>(
    `/revisions/diff?old=${encodeURIComponent(oldRef)}&new=${encodeURIComponent(newRef)}`,
  );
  return {
    from: text(raw.from),
    to: text(raw.to),
    added: (Array.isArray(raw.added) ? raw.added : []).flatMap((rule) => {
      const parsed = ruleOf(rule);
      return parsed === null ? [] : [parsed];
    }),
    removed: (Array.isArray(raw.removed) ? raw.removed : []).flatMap((rule) => {
      const parsed = ruleOf(rule);
      return parsed === null ? [] : [parsed];
    }),
    changed: (Array.isArray(raw.changed) ? raw.changed : []).flatMap((entry) => {
      const view = isRecord(entry) ? entry : {};
      const ruleId = text(view.rule_id);
      return ruleId === '' ? [] : [{ ruleId, fields: stringList(view.fields) }];
    }),
  };
}

/** Cuerpo de una regla que el dominio acepta (los selectores vacíos se omiten). */
export interface RuleInput {
  readonly id: string;
  readonly kind: string;
  readonly action: string;
  readonly scope: string;
  readonly priority: number;
  readonly enabled: boolean;
  readonly reason: string;
  readonly match: Readonly<Record<string, readonly (string | number)[]>>;
}

export interface MutationOptions {
  readonly expectedVersion: number;
  /** Alta con todos los selectores vacíos exige reconocimiento explícito del alcance. */
  readonly acknowledgeEmptySelector?: boolean;
}

function query(options: MutationOptions): string {
  const params = new URLSearchParams({ expected_version: String(options.expectedVersion) });
  if (options.acknowledgeEmptySelector === true) {
    params.set('acknowledge_empty_selector', 'true');
  }
  return params.toString();
}

export function createRule(input: RuleInput, options: MutationOptions): Promise<MutationOut> {
  return postJson<MutationOut>(`/rules?${query(options)}`, input);
}

export function updateRule(
  ruleId: string,
  input: RuleInput,
  options: MutationOptions,
): Promise<MutationOut> {
  return requestJson<MutationOut>(`/rules/${encodeURIComponent(ruleId)}?${query(options)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function deleteRule(ruleId: string, expectedVersion: number): Promise<MutationOut> {
  return requestJson<MutationOut>(
    `/rules/${encodeURIComponent(ruleId)}?expected_version=${expectedVersion}`,
    { method: 'DELETE' },
  );
}

/** Habilitar o deshabilitar sin reescribir la regla (cuenta como cambio del borrador). */
export function setRuleEnabled(
  ruleId: string,
  enabled: boolean,
  expectedVersion: number,
): Promise<MutationOut> {
  return postJson<MutationOut>(`/rules/${encodeURIComponent(ruleId)}/enabled`, {
    enabled,
    expected_version: expectedVersion,
  });
}

export function saveRevision(
  message: string,
  expectedHead: string | null,
  expectedVersion: number,
): Promise<components['schemas']['SaveOut']> {
  return postJson<components['schemas']['SaveOut']>('/revisions', {
    message,
    expected_head: expectedHead,
    expected_version: expectedVersion,
  });
}

export function restoreRevision(
  revisionId: string,
  expectedHead: string | null,
  expectedVersion: number,
): Promise<RevisionOut> {
  return postJson<RevisionOut>(`/revisions/${encodeURIComponent(revisionId)}/restore`, {
    expected_head: expectedHead,
    expected_version: expectedVersion,
  });
}
