import type { IssueOut, Rule } from '../api/rules';

/** Etiquetas de tipo de regla (`rules.KIND_LABELS`), en el orden de precedencia. */
export const KIND_LABELS: Readonly<Record<string, string>> = {
  whitelist: 'Whitelist (ALLOW)',
  blacklist: 'Blacklist (BLOCK)',
  deterministic: 'Determinista',
  ml: 'ML (solo ALERT/REVIEW)',
};

/** Ayuda de cada selector (`rules.SELECTOR_HELP`): explica el límite real, no lo maquilla. */
export const SELECTOR_HELP: Readonly<Record<string, string>> = {
  dst_net: 'IP o red CIDR de destino (IP sola = /32). Traducible a nftables.',
  dst_port: 'Puertos o intervalos a-b de destino; exige protocolo tcp/udp. Traducible.',
  protocol: 'tcp, udp o icmp. Traducible.',
  direction: 'Dirección respecto al perímetro; solo outbound es aplicable en el namespace.',
  domain:
    'Nombre observado (TLS SNI o HTTP Host). Exacto o *.base (subdominios, sin el apex). Solo ' +
    'monitorización: nftables no ve el SNI.',
  category: 'Categoría de servicio (provenance-rules-v1). Solo monitorización.',
  ml_score_min: 'Umbral del score ML para esta regla (no calibrado). Solo ALERT/REVIEW.',
};

/** Campos del editor: los del formulario más la identidad y el alcance. */
export const EDITOR_FIELDS = [
  'id',
  'kind',
  'action',
  'scope',
  'priority',
  'enabled',
  'reason',
  ...Object.keys(SELECTOR_HELP),
] as const;

/**
 * Campo del editor al que pertenece un problema de validación (`rules._field_of`).
 *
 * `match.dst_net[0]` es la fila del campo `dst_net`; una ruta desconocida es un error general:
 * nunca se atribuye a un campo al azar.
 */
export function fieldOf(issueField: string): string {
  const name = issueField.replace(/\[\d+\]$/, '').replace('match.', '');
  return (EDITOR_FIELDS as readonly string[]).includes(name) ? name : '_general';
}

/** Problemas agrupados por regla: la tabla de reglas muestra «N aviso(s)» por regla. */
export function issuesByRule(validation: {
  readonly errors: readonly IssueOut[];
  readonly warnings: readonly IssueOut[];
}): Map<string, number> {
  const counts = new Map<string, number>();
  for (const issue of [...validation.errors, ...validation.warnings]) {
    const ruleId = issue.rule_id ?? '—';
    counts.set(ruleId, (counts.get(ruleId) ?? 0) + 1);
  }
  return counts;
}

/** Una línea por selector declarado, con sus valores ya formateados. */
export function selectorRows(
  match: Readonly<Record<string, readonly (string | number)[]>>,
): { key: string; value: string }[] {
  return Object.entries(match).map(([key, values]) => ({ key, value: values.join(', ') }));
}

/** Tono de la insignia para un tipo de regla publicado; un tipo desconocido no se colorea. */
export function kindBadge(
  kind: string,
): 'whitelist' | 'blacklist' | 'deterministic' | 'ml' | undefined {
  return kind === 'whitelist' || kind === 'blacklist' || kind === 'deterministic' || kind === 'ml'
    ? kind
    : undefined;
}

/** Reglas habilitadas y desglose por tipo (`rules.render`). */
export function enabledCounts(rules: readonly Rule[]): {
  enabled: number;
  total: number;
  byKind: Readonly<Record<string, number>>;
} {
  const enabled = rules.filter((rule) => rule.enabled);
  const byKind: Record<string, number> = {};
  for (const kind of Object.keys(KIND_LABELS)) {
    byKind[kind] = enabled.filter((rule) => rule.kind === kind).length;
  }
  return { enabled: enabled.length, total: rules.length, byKind };
}

/** Suma de un diff (`+a · −b · ~c`), el resumen que el baseline da al guardar y restaurar. */
export function diffSummary(diff: {
  readonly added: readonly unknown[];
  readonly removed: readonly unknown[];
  readonly changed: readonly unknown[];
}): string {
  return `+${diff.added.length} · −${diff.removed.length} · ~${diff.changed.length}`;
}

/**
 * Descripción de una revisión guardada: `r0003 — Excepción para API de OpenAI`.
 *
 * Los selectores del simulador y del historial muestran el identificador **con** la descripción
 * que el operador escribió al guardar: `r0003` solo no dice qué cambió.
 */
export function describeRevision(revision: {
  readonly id: string;
  readonly message: string;
}): string {
  return revision.message === '' ? revision.id : `${revision.id} — ${revision.message}`;
}

/**
 * Etiqueta de una revisión base del simulador (`rules._simulation_tab.bases`).
 *
 * `head` se resuelve a la revisión que hoy es cabeza y se publica como
 * `HEAD (r0003 — descripción)`; sin cabeza guardada se dice lo único que se sabe.
 */
export function baseLabel(
  ref: string,
  revisions: readonly { readonly id: string; readonly message: string }[],
  head: string | null,
): string {
  if (ref === 'empty') return 'Vacía (sin reglas)';
  if (ref === 'head') {
    const current = revisions.find((revision) => revision.id === head);
    return current === undefined ? 'HEAD guardado' : `HEAD (${describeRevision(current)})`;
  }
  const revision = revisions.find((item) => item.id === ref);
  return revision === undefined ? ref : describeRevision(revision);
}

/** Las primeras 8 cifras de un digest, o «—» (`rules._short`). */
export function shortDigest(digest: string | null): string {
  return digest === null || digest === '' ? '—' : digest.slice(0, 8);
}

/**
 * Errores por campo del contrato (`error.fields`) traducidos a los campos del editor.
 *
 * El contrato los publica como `<id-de-la-regla>.<ruta>`, p. ej. `blk-x.match.dst_port`; la ruta
 * se reduce con `fieldOf` para que cada mensaje caiga bajo su control. Lo que no se reconoce va a
 * `_general`, que el editor muestra arriba y nunca se pierde.
 */
export function fieldErrors(
  fields: Readonly<Record<string, string>>,
  ruleId: string,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const [key, message] of Object.entries(fields)) {
    const path = key.startsWith(`${ruleId}.`) ? key.slice(ruleId.length + 1) : key;
    const field = fieldOf(path);
    errors[field] = errors[field] === undefined ? message : `${errors[field]}; ${message}`;
  }
  return errors;
}
