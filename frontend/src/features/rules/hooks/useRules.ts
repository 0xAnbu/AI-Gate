/**
 * Enlaces React Query con el contrato de reglas.
 *
 * Los hooks son la única costura entre transporte y componentes: las vistas
 * reciben datos ya tipados y nunca hacen `fetch`. Toda mutación del borrador
 * refresca el borrador y el historial, porque publicar y editar comparten
 * almacén; y toda consulta que dependa del estado del borrador lleva su
 * `version` en la clave, de modo que un cambio del borrador nunca deja en caché
 * un resultado que ya no describe el estado real.
 */

import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  createRule,
  deleteRule,
  fetchRuleDraft,
  fetchRuleSchema,
  importRules,
  setRuleEnabled,
  updateRule,
  validateRuleSet,
  type DraftMutationOptions,
} from '../api';
import type { PolicyRule, RuleDraft, RulePayload, RuleValidationReport } from '../types';
import { toRulePayload } from '../types';

export const RULES_KEY = ['rules'] as const;
export const REVISIONS_KEY = ['revisions'] as const;

/** El contrato del editor cambia con el backend, no con el borrador: 5 min de frescura. */
export const ruleSchemaQueryOptions = () =>
  queryOptions({
    queryKey: [...RULES_KEY, 'schema'],
    queryFn: ({ signal }) => fetchRuleSchema(signal),
    staleTime: 5 * 60_000,
  });

/**
 * Borrador vigente. Sin frescura: cualquier mutación debe verse al instante y la
 * versión es la que viaja como `expected_version`.
 */
export const ruleDraftQueryOptions = (version?: number) =>
  queryOptions({
    queryKey: [...RULES_KEY, 'draft', version ?? 'live'],
    queryFn: ({ signal }) => fetchRuleDraft(signal),
    staleTime: 0,
  });

export function useRuleSchema() {
  return useQuery(ruleSchemaQueryOptions());
}

/**
 * Borrador vigente. `version` se acepta para poder fijar en la clave la versión
 * que el operador está viendo (por ejemplo, la de una simulación en curso).
 */
export function useRuleDraft(version?: number) {
  return useQuery(ruleDraftQueryOptions(version));
}

/** Invalida todo lo que depende del borrador: borrador, historial y simulaciones. */
function useRefreshDraft() {
  const client = useQueryClient();
  return (draft?: RuleDraft) => {
    if (draft) client.setQueryData(ruleDraftQueryOptions().queryKey, draft);
    void client.invalidateQueries({ queryKey: RULES_KEY });
    void client.invalidateQueries({ queryKey: REVISIONS_KEY });
  };
}

export interface CreateRuleVariables extends DraftMutationOptions {
  payload: RulePayload;
}

export interface UpdateRuleVariables extends DraftMutationOptions {
  ruleId: string;
  payload: RulePayload;
}

export interface DeleteRuleVariables extends DraftMutationOptions {
  ruleId: string;
}

export interface EnabledVariables {
  ruleId: string;
  enabled: boolean;
  expectedVersion?: number | null;
}

/** Alta en el borrador: devuelve el borrador resultante y el id aceptado. */
export function useCreateRule() {
  const refresh = useRefreshDraft();
  return useMutation({
    mutationFn: (variables: CreateRuleVariables) =>
      createRule(variables.payload, {
        expectedVersion: variables.expectedVersion,
        acknowledgeEmptySelector: variables.acknowledgeEmptySelector,
      }),
    onSuccess: (result) => refresh(result.draft),
  });
}

export function useUpdateRule() {
  const refresh = useRefreshDraft();
  return useMutation({
    mutationFn: (variables: UpdateRuleVariables) =>
      updateRule(variables.ruleId, variables.payload, {
        expectedVersion: variables.expectedVersion,
        acknowledgeEmptySelector: variables.acknowledgeEmptySelector,
      }),
    onSuccess: (result) => refresh(result.draft),
  });
}

export function useDeleteRule() {
  const refresh = useRefreshDraft();
  return useMutation({
    mutationFn: (variables: DeleteRuleVariables) =>
      deleteRule(variables.ruleId, { expectedVersion: variables.expectedVersion }),
    onSuccess: (result) => refresh(result.draft),
  });
}

export function useSetRuleEnabled() {
  const refresh = useRefreshDraft();
  return useMutation({
    mutationFn: (variables: EnabledVariables) =>
      setRuleEnabled(variables.ruleId, variables.enabled, variables.expectedVersion),
    onSuccess: (result) => refresh(result.draft),
  });
}

/**
 * Validación sin escritura (`POST /rules/validate`). Es una mutación HTTP porque
 * el contrato la declara así, no porque modifique nada: el informe es del
 * backend y aquí solo se presenta.
 */
export function useValidateRules() {
  return useMutation<RuleValidationReport, unknown, PolicyRule[]>({
    mutationFn: (rules) => validateRuleSet(rules.map(toRulePayload)),
  });
}

/** Sustituye el borrador completo con las mismas precondiciones que un alta. */
export function useImportRules() {
  const refresh = useRefreshDraft();
  return useMutation({
    mutationFn: (variables: DraftMutationOptions & { rules: RulePayload[] }) =>
      importRules(variables.rules, {
        expectedVersion: variables.expectedVersion,
        acknowledgeEmptySelector: variables.acknowledgeEmptySelector,
      }),
    onSuccess: (result) => refresh(result.draft),
  });
}
