/**
 * Vistas tipadas del contrato de reglas y revisiones.
 *
 * El backend publica los cuerpos de regla como mapas abiertos (`dict[str, Any]`
 * en `DraftOut.rules`), así que aquí no se declara una segunda copia de la
 * tabla de reglas: se **estrechan** los campos que la interfaz usa y las
 * enumeraciones del editor se leen de `GET /rules/schema`. Lo que el backend no
 * afirma no se inventa: si un campo falta, se registra como ausente y se pinta
 * como tal.
 *
 * El navegador no decide nada aquí: `selectorsEmpty` describe la forma del
 * formulario, no un veredicto de validez. Quién exige el reconocimiento de una
 * regla sin selectores es el backend (`no_selectors`).
 */

/** Códigos estables del contrato que la interfaz reconoce sin leer el mensaje. */
export const RULE_ERROR_CODES = {
  /** Otro escritor cambió el borrador: recargar y reintentar. */
  conflict: 'revision_conflict',
  /** El dominio rechazó la regla; `fields` señala el campo. */
  invalid: 'rule_invalid',
  /** Almacén de políticas inconsistente. */
  store: 'store_error',
  /** Confirmación caducada o invalidada por cambio de estado. */
  stale: 'stale',
  /** Capacidad o precondición incumplida. */
  precondition: 'precondition_failed',
  /** La regla no declara selectores: exige reconocimiento explícito. */
  noSelectors: 'no_selectors',
} as const;

/** Problema localizado en un campo (`IssueOut`). */
export interface RuleIssue {
  ruleId: string | null;
  field: string;
  code: string;
  message: string;
  related: string[];
}

/** Informe de `POST /rules/validate` (`ValidationOut`). */
export interface RuleValidationReport {
  ok: boolean;
  errors: RuleIssue[];
  warnings: RuleIssue[];
}

/** Selectores de una regla (`Rule.match`), ya normalizados como listas de texto. */
export interface RuleSelectors {
  dstNet: string[];
  dstPort: string[];
  protocol: string[];
  direction: string[];
  domain: string[];
  category: string[];
  /** Umbral ML; solo lo usan las reglas `kind: ml`. */
  mlScoreMin: number | null;
}

/** Una regla del borrador tal como la publica el backend. */
export interface PolicyRule {
  id: string;
  kind: string;
  action: string;
  priority: number;
  enabled: boolean;
  reason: string;
  scope: string;
  selectors: RuleSelectors;
}

/** Cuerpo de escritura de una regla (nombres del contrato, en `snake_case`). */
export interface RuleMatchPayload {
  dst_net?: string[];
  dst_port?: string[];
  protocol?: string[];
  direction?: string[];
  domain?: string[];
  category?: string[];
  ml_score_min?: number;
}

export interface RulePayload {
  id: string;
  kind: string;
  action: string;
  priority: number;
  enabled: boolean;
  reason: string;
  scope: string;
  match?: RuleMatchPayload;
}

/** Borrador vigente (`DraftOut`). */
export interface RuleDraft {
  head: string | null;
  base: string | null;
  version: number;
  rules: PolicyRule[];
}

/** Fila de la tabla de límites de selectores (`/rules/schema`). */
export interface SelectorLimitRow {
  selector: string;
  decision: string;
  mechanism: string;
  limitation: string;
}

/** Contrato del editor que publica el backend: nada de esto se escribe aquí. */
export interface RuleSchema {
  kinds: string[];
  actions: string[];
  allowedActions: Record<string, string[]>;
  protocols: string[];
  directions: string[];
  categories: string[];
  defaultPriority: number;
  selectorTable: SelectorLimitRow[];
  requiresEmptySelectorAck: boolean;
  emptySelectorCode: string;
}

/** Resultado de una mutación del borrador (`MutationOut`). Nada surte efecto de red. */
export interface RuleMutation {
  draft: RuleDraft;
  ruleId: string;
}

/** Resumen de una revisión (`Revision.summary()`), tal como aparece en `/revisions`. */
export interface RevisionSummary {
  id: string;
  parent: string | null;
  createdAt: string;
  message: string;
  restoredFrom: string | null;
  ruleCount: number;
  enabled: number;
  digest: string;
  isHead: boolean;
  saved: boolean;
  applied: boolean;
}

/** Revisión completa con sus reglas (`RevisionOut` o `SaveOut.revision`). */
export interface RevisionDetail extends RevisionSummary {
  seq: number;
  rules: PolicyRule[];
  /** `true` cuando `POST /revisions` creó una revisión nueva; `false` si no hubo cambios. */
  created: boolean | null;
  /** Estado declarado por el backend (`not_applied`): guardar no aplica nada. */
  effectiveState: string | null;
}

/** Cambio de campos de una regla entre dos revisiones (`/revisions/diff`). */
export interface RuleFieldChange {
  ruleId: string;
  fields: string[];
  before: PolicyRule | null;
  after: PolicyRule | null;
}

/** Diferencia calculada en backend entre dos revisiones. */
export interface RevisionDiff {
  from: string;
  to: string;
  added: PolicyRule[];
  removed: PolicyRule[];
  changed: RuleFieldChange[];
  unchanged: number;
}

/** Filtros de la tabla: se aplican sobre datos ya publicados, sin reinterpretarlos. */
export interface RuleFiltersValue {
  query: string;
  kind: string;
  action: string;
  scope: string;
}

export const EMPTY_FILTERS: RuleFiltersValue = { query: '', kind: '', action: '', scope: '' };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

export function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

export function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === 'string' && item.trim() !== '') return [item];
    if (typeof item === 'number' && Number.isFinite(item)) return [String(item)];
    return [];
  });
}

/** `match` del contrato → selectores tipados. Las listas ausentes quedan vacías. */
export function toSelectors(payload: unknown): RuleSelectors {
  const match = isRecord(payload) ? payload : {};
  return {
    dstNet: textList(match.dst_net),
    dstPort: textList(match.dst_port),
    protocol: textList(match.protocol),
    direction: textList(match.direction),
    domain: textList(match.domain),
    category: textList(match.category),
    mlScoreMin: count(match.ml_score_min),
  };
}

/**
 * ¿La regla no declara ningún selector de flujo?
 *
 * Misma definición que el dominio: `ml_score_min` no restringe flujos por sí
 * solo, así que no cuenta. Es una lectura de la forma del dato para poder
 * ofrecer el reconocimiento explícito; la garantía la ejecuta el backend.
 */
export function selectorsAreEmpty(selectors: RuleSelectors): boolean {
  return (
    selectors.dstNet.length === 0 &&
    selectors.dstPort.length === 0 &&
    selectors.protocol.length === 0 &&
    selectors.direction.length === 0 &&
    selectors.domain.length === 0 &&
    selectors.category.length === 0
  );
}

/** Regla del contrato → vista. `null` si falta la identidad o el tipo. */
export function toRule(payload: unknown): PolicyRule | null {
  if (!isRecord(payload)) return null;
  const id = text(payload.id);
  const kind = text(payload.kind);
  const action = text(payload.action);
  const scope = text(payload.scope);
  if (!id || !kind || !action || !scope) return null;
  return {
    id,
    kind,
    action,
    priority: count(payload.priority) ?? 0,
    enabled: bool(payload.enabled) ?? true,
    reason: text(payload.reason) ?? '',
    scope,
    selectors: toSelectors(payload.match),
  };
}

export function toRuleList(payload: unknown): PolicyRule[] {
  if (!Array.isArray(payload)) return [];
  const out: PolicyRule[] = [];
  for (const item of payload) {
    const rule = toRule(item);
    if (rule) out.push(rule);
  }
  return out;
}

/**
 * Vista de regla → cuerpo de escritura.
 *
 * Solo viajan los campos que el formulario declaró: un selector vacío no se
 * envía (`unknown_field` y `no_selectors` los juzga el backend, no esto). El
 * `id` va siempre, también en la edición, porque el contrato exige que coincida
 * con el de la ruta.
 */
export function toRulePayload(rule: PolicyRule): RulePayload {
  const match: RuleMatchPayload = {};
  if (rule.selectors.dstNet.length > 0) match.dst_net = rule.selectors.dstNet;
  if (rule.selectors.dstPort.length > 0) match.dst_port = rule.selectors.dstPort;
  if (rule.selectors.protocol.length > 0) match.protocol = rule.selectors.protocol;
  if (rule.selectors.direction.length > 0) match.direction = rule.selectors.direction;
  if (rule.selectors.domain.length > 0) match.domain = rule.selectors.domain;
  if (rule.selectors.category.length > 0) match.category = rule.selectors.category;
  if (rule.selectors.mlScoreMin !== null) match.ml_score_min = rule.selectors.mlScoreMin;
  const payload: RulePayload = {
    id: rule.id,
    kind: rule.kind,
    action: rule.action,
    priority: rule.priority,
    enabled: rule.enabled,
    reason: rule.reason,
    scope: rule.scope,
  };
  if (Object.keys(match).length > 0) payload.match = match;
  return payload;
}

/** Regla vacía para el alta: el `id` lo escribe el operador, nada se adivina. */
export function emptyRule(defaultPriority: number): PolicyRule {
  return {
    id: '',
    kind: '',
    action: '',
    priority: defaultPriority,
    enabled: true,
    reason: '',
    scope: '',
    selectors: {
      dstNet: [],
      dstPort: [],
      protocol: [],
      direction: [],
      domain: [],
      category: [],
      mlScoreMin: null,
    },
  };
}

export function toDraft(payload: unknown): RuleDraft {
  const body = isRecord(payload) ? payload : {};
  return {
    head: text(body.head),
    base: text(body.base),
    version: count(body.version) ?? 0,
    rules: toRuleList(body.rules),
  };
}

export function toMutation(payload: unknown): RuleMutation {
  const body = isRecord(payload) ? payload : {};
  return { draft: toDraft(body.draft), ruleId: text(body.rule_id) ?? '' };
}

export function toSchema(payload: unknown): RuleSchema {
  const body = isRecord(payload) ? payload : {};
  const allowed = isRecord(body.allowed_actions) ? body.allowed_actions : {};
  const allowedActions: Record<string, string[]> = {};
  for (const [kind, actions] of Object.entries(allowed)) {
    allowedActions[kind] = textList(actions);
  }
  const table = Array.isArray(body.selector_table) ? body.selector_table : [];
  return {
    kinds: textList(body.kinds),
    actions: textList(body.actions),
    allowedActions,
    protocols: textList(body.protocols),
    directions: textList(body.directions),
    categories: textList(body.categories),
    defaultPriority: count(body.default_priority) ?? 100,
    selectorTable: table.flatMap((row) => {
      if (!isRecord(row)) return [];
      return [
        {
          selector: text(row.selector) ?? '',
          decision: text(row.decision) ?? '',
          mechanism: text(row.mechanism) ?? '',
          limitation: text(row.limitation) ?? '',
        },
      ];
    }),
    // Los valores del contrato mandan; el respaldo solo evita una vista muda.
    requiresEmptySelectorAck: bool(body.requires_empty_selector_ack) ?? true,
    emptySelectorCode: text(body.empty_selector_code) ?? RULE_ERROR_CODES.noSelectors,
  };
}

export function toValidationReport(payload: unknown): RuleValidationReport {
  const body = isRecord(payload) ? payload : {};
  return {
    ok: bool(body.ok) ?? false,
    errors: toIssueList(body.errors),
    warnings: toIssueList(body.warnings),
  };
}

export function toIssueList(payload: unknown): RuleIssue[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((item) => {
    if (!isRecord(item)) return [];
    const field = text(item.field);
    const code = text(item.code);
    if (code === null) return [];
    return [
      {
        ruleId: text(item.rule_id),
        field: field ?? '',
        code,
        message: text(item.message) ?? '',
        related: textList(item.related),
      },
    ];
  });
}

export function toRevisionSummary(payload: unknown): RevisionSummary | null {
  if (!isRecord(payload)) return null;
  const id = text(payload.id);
  if (!id) return null;
  return {
    id,
    parent: text(payload.parent),
    createdAt: text(payload.created_at) ?? '',
    message: text(payload.message) ?? '',
    restoredFrom: text(payload.restored_from),
    ruleCount: count(payload.rules) ?? 0,
    enabled: count(payload.enabled) ?? 0,
    digest: text(payload.digest) ?? '',
    isHead: bool(payload.is_head) ?? false,
    saved: bool(payload.saved) ?? true,
    applied: bool(payload.applied) ?? false,
  };
}

export function toRevisionList(payload: unknown): RevisionSummary[] {
  if (!Array.isArray(payload)) return [];
  const out: RevisionSummary[] = [];
  for (const item of payload) {
    const revision = toRevisionSummary(item);
    if (revision) out.push(revision);
  }
  return out;
}

export function toRevisionDetail(payload: unknown): RevisionDetail | null {
  if (!isRecord(payload)) return null;
  const summary = toRevisionSummary(payload);
  if (!summary) return null;
  return {
    ...summary,
    seq: count(payload.seq) ?? 0,
    rules: toRuleList(payload.rules),
    created: bool(payload.created),
    effectiveState: text(payload.effective_state),
  };
}

export function toDiff(payload: unknown): RevisionDiff | null {
  if (!isRecord(payload)) return null;
  const from = text(payload.from);
  const to = text(payload.to);
  if (!from || !to) return null;
  const changed = Array.isArray(payload.changed) ? payload.changed : [];
  return {
    from,
    to,
    added: toRuleList(payload.added),
    removed: toRuleList(payload.removed),
    changed: changed.flatMap((item) => {
      if (!isRecord(item)) return [];
      const ruleId = text(item.rule_id);
      if (!ruleId) return [];
      return [
        {
          ruleId,
          fields: textList(item.fields),
          before: toRule(item.before),
          after: toRule(item.after),
        },
      ];
    }),
    unchanged: count(payload.unchanged) ?? 0,
  };
}

/**
 * Texto de una regla para la tabla: los selectores tal como se declararon,
 * sin interpretarlos ni completarlos.
 */
export function describeSelectors(selectors: RuleSelectors): string {
  const parts: string[] = [];
  if (selectors.protocol.length > 0) parts.push(`proto ${selectors.protocol.join('/')}`);
  if (selectors.dstNet.length > 0) parts.push(`dst ${selectors.dstNet.join(', ')}`);
  if (selectors.dstPort.length > 0) parts.push(`puerto ${selectors.dstPort.join(', ')}`);
  if (selectors.direction.length > 0) parts.push(`dir ${selectors.direction.join('/')}`);
  if (selectors.domain.length > 0) parts.push(`dominio ${selectors.domain.join(', ')}`);
  if (selectors.category.length > 0) parts.push(`cat ${selectors.category.join(', ')}`);
  if (selectors.mlScoreMin !== null) parts.push(`ml≥${selectors.mlScoreMin}`);
  return parts.length > 0 ? parts.join(' · ') : 'sin selectores';
}

/** Filtro honesto: compara el texto ya publicado, no deduce propiedades. */
export function filterRules(rules: PolicyRule[], filters: RuleFiltersValue): PolicyRule[] {
  const query = filters.query.trim().toLowerCase();
  return rules.filter((rule) => {
    if (filters.kind && rule.kind !== filters.kind) return false;
    if (filters.action && rule.action !== filters.action) return false;
    if (filters.scope && rule.scope !== filters.scope) return false;
    if (!query) return true;
    const haystack = [
      rule.id,
      rule.kind,
      rule.action,
      rule.scope,
      rule.reason,
      describeSelectors(rule.selectors),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });
}

/** Ámbitos distintos ya publicados en el borrador (para el filtro, sin inventarlos). */
export function distinctScopes(rules: PolicyRule[]): string[] {
  return [...new Set(rules.map((rule) => rule.scope))].sort();
}
