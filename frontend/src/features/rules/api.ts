/**
 * Llamadas tipadas al contrato de reglas y revisiones.
 *
 * Todo el transporte sale de `src/api/client.ts` (que resuelve la sesión, el
 * token CSRF y traduce `{ error: { code, message, fields } }` a `ApiError`).
 * Aquí solo se componen rutas, cuerpos y el estrechado de la respuesta a las
 * vistas de `./types`.
 *
 * `expected_version` se envía siempre que el operador haya visto una versión del
 * borrador: es la única protección contra escritores concurrentes, y quien
 * decide si hay conflicto es el backend (`409 revision_conflict`).
 * `acknowledge_empty_selector` solo refleja un reconocimiento explícito del
 * operador en la interfaz; la exigencia la impone el dominio (`no_selectors`).
 */

import { apiGet, apiRequest } from '../../api/client';
import {
  toDiff,
  toDraft,
  toMutation,
  toRevisionDetail,
  toRevisionList,
  toSchema,
  toValidationReport,
  type RevisionDetail,
  type RevisionDiff,
  type RevisionSummary,
  type RuleDraft,
  type RuleMutation,
  type RulePayload,
  type RuleSchema,
  type RuleValidationReport,
} from './types';

/** Opciones comunes de las mutaciones del borrador. */
export interface DraftMutationOptions {
  /** Versión del borrador que vio el operador; sin ella no hay detección de conflicto. */
  expectedVersion?: number | null;
  /** El operador reconoció que la regla no declara selectores. */
  acknowledgeEmptySelector?: boolean;
}

function mutationQuery(options: DraftMutationOptions): string {
  const params = new URLSearchParams();
  if (typeof options.expectedVersion === 'number') {
    params.set('expected_version', String(options.expectedVersion));
  }
  if (options.acknowledgeEmptySelector) params.set('acknowledge_empty_selector', 'true');
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}

/** Contrato del editor: tipos, acciones permitidas, protocolos y límites de selectores. */
export async function fetchRuleSchema(signal?: AbortSignal): Promise<RuleSchema> {
  return toSchema(await apiGet<unknown>('/rules/schema', signal));
}

/** Borrador vigente, con su `version`. */
export async function fetchRuleDraft(signal?: AbortSignal): Promise<RuleDraft> {
  return toDraft(await apiGet<unknown>('/rules/draft', signal));
}

/** Alta en el borrador. No aplica nada: requiere publicar una revisión después. */
export async function createRule(
  payload: RulePayload,
  options: DraftMutationOptions = {},
): Promise<RuleMutation> {
  return toMutation(
    await apiRequest<unknown>(`/rules${mutationQuery(options)}`, {
      method: 'POST',
      body: payload,
    }),
  );
}

/** Edición de una regla existente; el `id` del cuerpo debe coincidir con la ruta. */
export async function updateRule(
  ruleId: string,
  payload: RulePayload,
  options: DraftMutationOptions = {},
): Promise<RuleMutation> {
  return toMutation(
    await apiRequest<unknown>(`/rules/${encodeURIComponent(ruleId)}${mutationQuery(options)}`, {
      method: 'PUT',
      body: payload,
    }),
  );
}

export async function deleteRule(
  ruleId: string,
  options: DraftMutationOptions = {},
): Promise<RuleMutation> {
  return toMutation(
    await apiRequest<unknown>(`/rules/${encodeURIComponent(ruleId)}${mutationQuery(options)}`, {
      method: 'DELETE',
    }),
  );
}

/** Habilita o deshabilita sin tocar el resto de la regla. */
export async function setRuleEnabled(
  ruleId: string,
  enabled: boolean,
  expectedVersion?: number | null,
): Promise<RuleMutation> {
  return toMutation(
    await apiRequest<unknown>(`/rules/${encodeURIComponent(ruleId)}/enabled`, {
      method: 'POST',
      body: { enabled, expected_version: expectedVersion ?? null },
    }),
  );
}

/** Valida un conjunto de reglas sin tocar el almacén (`POST /rules/validate`). */
export async function validateRuleSet(
  rules: RulePayload[],
  signal?: AbortSignal,
): Promise<RuleValidationReport> {
  return toValidationReport(
    await apiRequest<unknown>('/rules/validate', {
      method: 'POST',
      body: rules,
      ...(signal ? { signal } : {}),
    }),
  );
}

/** Sustituye el borrador completo, con las mismas precondiciones que un alta. */
export async function importRules(
  rules: RulePayload[],
  options: DraftMutationOptions = {},
): Promise<RuleMutation> {
  return toMutation(
    await apiRequest<unknown>('/rules/import', {
      method: 'POST',
      body: {
        rules,
        expected_version: options.expectedVersion ?? null,
        acknowledge_empty_selector: options.acknowledgeEmptySelector === true,
      },
    }),
  );
}

/**
 * `RevisionOut`, `SaveOut` y `POST /revisions/{id}/restore` envuelven la revisión
 * en una clave `revision`; estrechar con `in` deja el valor como `unknown` y
 * `toRevisionDetail` lo valida campo a campo.
 */
function unwrapRevision(payload: unknown): unknown {
  if (typeof payload === 'object' && payload !== null && 'revision' in payload) {
    return payload.revision;
  }
  return payload;
}

/** Historial publicado, de la revisión más reciente a la más antigua. */
export async function fetchRevisions(signal?: AbortSignal): Promise<RevisionSummary[]> {
  return toRevisionList(await apiGet<unknown>('/revisions', signal));
}

export async function fetchRevision(
  revisionId: string,
  signal?: AbortSignal,
): Promise<RevisionDetail | null> {
  const payload = await apiGet<unknown>(`/revisions/${encodeURIComponent(revisionId)}`, signal);
  return toRevisionDetail(unwrapRevision(payload));
}

/** Diferencia entre dos revisiones, calculada en backend. */
export async function fetchRevisionDiff(
  oldRef: string,
  newRef: string,
  signal?: AbortSignal,
): Promise<RevisionDiff | null> {
  const params = new URLSearchParams({ old: oldRef, new: newRef });
  return toDiff(await apiGet<unknown>(`/revisions/diff?${params.toString()}`, signal));
}

/** Publica el borrador como revisión. Guardar nunca aplica nada. */
export async function saveRevision(
  message: string,
  expectedVersion?: number | null,
): Promise<RevisionDetail | null> {
  const payload = await apiRequest<unknown>('/revisions', {
    method: 'POST',
    body: { message, expected_version: expectedVersion ?? null },
  });
  return toRevisionDetail(unwrapRevision(payload));
}

/** Restaura una revisión sustituyendo el borrador (no aplica nada en el sistema). */
export async function restoreRevision(
  revisionId: string,
  message: string,
  expectedVersion?: number | null,
): Promise<RevisionDetail | null> {
  const payload = await apiRequest<unknown>(
    `/revisions/${encodeURIComponent(revisionId)}/restore`,
    { method: 'POST', body: { message, expected_version: expectedVersion ?? null } },
  );
  return toRevisionDetail(unwrapRevision(payload));
}
