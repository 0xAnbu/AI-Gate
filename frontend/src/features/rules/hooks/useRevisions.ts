/**
 * Enlaces React Query con el historial de revisiones.
 *
 * Guardar publica el borrador (nunca aplica nada) y restaurar sustituye el
 * borrador por una revisión anterior; ambas mandan `expected_version`, porque la
 * única protección contra escritores concurrentes es que el backend compare la
 * versión que el operador vio con la vigente (`409 revision_conflict`).
 */

import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  fetchRevision,
  fetchRevisionDiff,
  fetchRevisions,
  restoreRevision,
  saveRevision,
} from '../api';
import { REVISIONS_KEY, RULES_KEY } from './useRules';

/** Historial publicado, sin frescura: se relee tras cada publicación o restauración. */
export const revisionsQueryOptions = () =>
  queryOptions({
    queryKey: [...REVISIONS_KEY, 'list'],
    queryFn: ({ signal }) => fetchRevisions(signal),
    staleTime: 0,
  });

/**
 * Diferencia entre dos referencias. Lleva la `version` del borrador en la clave:
 * `old`/`new` admiten `draft`, y un borrador distinto es otra diferencia.
 */
export const revisionDiffQueryOptions = (
  oldRef: string | null,
  newRef: string | null,
  draftVersion: number,
) =>
  queryOptions({
    queryKey: [...REVISIONS_KEY, 'diff', oldRef, newRef, draftVersion],
    queryFn: ({ signal }) => fetchRevisionDiff(oldRef ?? '', newRef ?? '', signal),
    enabled: oldRef !== null && newRef !== null && oldRef !== newRef,
    staleTime: 0,
  });

export function useRevisions() {
  return useQuery(revisionsQueryOptions());
}

export function useRevision(revisionId: string | null) {
  return useQuery(
    queryOptions({
      queryKey: [...REVISIONS_KEY, 'detail', revisionId],
      queryFn: ({ signal }) => fetchRevision(revisionId ?? '', signal),
      enabled: revisionId !== null,
      staleTime: 0,
    }),
  );
}

export function useRevisionDiff(
  oldRef: string | null,
  newRef: string | null,
  draftVersion: number,
) {
  return useQuery(revisionDiffQueryOptions(oldRef, newRef, draftVersion));
}

export interface SaveRevisionVariables {
  message: string;
  expectedVersion: number;
}

/** Publica el borrador como revisión. */
export function useSaveRevision() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (variables: SaveRevisionVariables) =>
      saveRevision(variables.message, variables.expectedVersion),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: REVISIONS_KEY });
      void client.invalidateQueries({ queryKey: RULES_KEY });
    },
  });
}

export interface RestoreRevisionVariables {
  revisionId: string;
  message: string;
  expectedVersion: number;
}

/** Restaura una revisión sustituyendo el borrador; no aplica nada en el sistema. */
export function useRestoreRevision() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (variables: RestoreRevisionVariables) =>
      restoreRevision(variables.revisionId, variables.message, variables.expectedVersion),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: RULES_KEY });
      void client.invalidateQueries({ queryKey: REVISIONS_KEY });
    },
  });
}
