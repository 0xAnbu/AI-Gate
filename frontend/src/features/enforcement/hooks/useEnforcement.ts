/**
 * Enlaces React Query con el contrato de enforcement.
 *
 * El estado del helper y el journal de operaciones son consultas distintas:
 * la primera puede quedar obsoleta hasta que el operador pida un refresco
 * explícito; el journal es la fuente de verdad de lo que ya se pidió. Ningún
 * hook dispara `POST /enforcement/status/refresh` al montar: consultar nunca
 * refresca.
 */

import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import {
  confirmOperation,
  fetchOperation,
  fetchOperations,
  fetchStatus,
  prepareOperation,
  refreshStatus,
  resolveOperation,
} from '../api';
import type {
  ConfirmInput,
  ConfirmationView,
  JournalView,
  OperationSummary,
  PrepareInput,
  StatusView,
} from '../types';

const STATUS_KEY = ['enforcement', 'status'] as const;
const JOURNAL_KEY = ['enforcement', 'journal'] as const;

const operationKey = (operationId: string) => ['enforcement', 'operation', operationId] as const;

export const statusQueryOptions = () =>
  queryOptions({
    queryKey: STATUS_KEY,
    queryFn: ({ signal }) => fetchStatus(signal),
    staleTime: 5_000,
  });

/** Último estado conocido; nunca refresca por su cuenta. */
export function useEnforcementStatus(): UseQueryResult<StatusView> {
  return useQuery(statusQueryOptions());
}

/** Acción explícita del operador: consulta al helper y sustituye el estado en caché. */
export function useRefreshStatus() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => refreshStatus(),
    onSuccess: (view) => client.setQueryData(STATUS_KEY, view),
  });
}

export const journalQueryOptions = () =>
  queryOptions({
    queryKey: JOURNAL_KEY,
    queryFn: ({ signal }) => fetchOperations(signal),
    // Sin frescura garantizada: recargar la página debe volver a leer el journal
    // para no ocultar una operación en curso.
    staleTime: 0,
  });

export function useJournal(): UseQueryResult<JournalView> {
  return useQuery(journalQueryOptions());
}

/** Detalle de una operación concreta; deshabilitado mientras no haya selección. */
export function useOperation(operationId: string | null): UseQueryResult<OperationSummary> {
  return useQuery(
    queryOptions({
      queryKey: operationKey(operationId ?? ''),
      queryFn: ({ signal }) => fetchOperation(operationId as string, signal),
      enabled: operationId !== null,
      staleTime: 0,
    }),
  );
}

/** Prepara una confirmación; no envía nada al helper. */
export function usePrepareOperation() {
  return useMutation<ConfirmationView, unknown, PrepareInput>({
    mutationFn: (input) => prepareOperation(input),
  });
}

/** Consume la confirmación y deja el journal y el estado a la vista. */
export function useConfirmOperation() {
  const client = useQueryClient();
  return useMutation<OperationSummary, unknown, ConfirmInput>({
    mutationFn: (input) => confirmOperation(input),
    onSuccess: (operation) => {
      client.setQueryData(operationKey(operation.id), operation);
      void client.invalidateQueries({ queryKey: JOURNAL_KEY });
      void client.invalidateQueries({ queryKey: STATUS_KEY });
    },
  });
}

/** Resolución explícita de una operación sin resolver (nunca reenvía). */
export function useResolveOperation() {
  const client = useQueryClient();
  return useMutation<OperationSummary, unknown, string>({
    mutationFn: (operationId) => resolveOperation(operationId),
    onSuccess: (operation) => {
      client.setQueryData(operationKey(operation.id), operation);
      void client.invalidateQueries({ queryKey: JOURNAL_KEY });
      void client.invalidateQueries({ queryKey: STATUS_KEY });
    },
  });
}
