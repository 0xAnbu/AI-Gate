/**
 * Enlaces de React Query con el contrato de sistema.
 *
 * Los hooks son la única costura entre transporte y componentes: las páginas y
 * el layout reciben datos ya tipados, nunca hacen `fetch`.
 */

import { queryOptions, useQuery } from '@tanstack/react-query';

import { fetchCapabilities, fetchHealth } from '../api/system';

/** El estado del sistema cambia poco: 10 s de frescura (el reintento lo fija el cliente). */
export const healthQueryOptions = () =>
  queryOptions({
    queryKey: ['system', 'health'],
    queryFn: ({ signal }) => fetchHealth(signal),
    staleTime: 10_000,
  });

export const capabilitiesQueryOptions = () =>
  queryOptions({
    queryKey: ['system', 'capabilities'],
    queryFn: ({ signal }) => fetchCapabilities(signal),
    staleTime: 10_000,
  });

export function useHealth() {
  return useQuery(healthQueryOptions());
}

export function useCapabilities() {
  return useQuery(capabilitiesQueryOptions());
}
