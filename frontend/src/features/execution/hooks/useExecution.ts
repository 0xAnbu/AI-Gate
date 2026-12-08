/**
 * Enlace React Query con el contrato de ejecución.
 *
 * La vista la observa el backend en cada petición, así que la frescura es corta
 * y no hay mutaciones: aquí solo se lee.
 */

import { queryOptions, useQuery, type UseQueryResult } from '@tanstack/react-query';

import { fetchExecutionStatus } from '../api';
import type { ExecutionView } from '../types';

export const executionQueryOptions = () =>
  queryOptions({
    queryKey: ['execution', 'status'] as const,
    queryFn: ({ signal }) => fetchExecutionStatus(signal),
    staleTime: 5_000,
  });

export function useExecutionContext(): UseQueryResult<ExecutionView> {
  return useQuery(executionQueryOptions());
}
