import { useQuery } from '@tanstack/react-query';

import { fetchSources, runMonitor } from '../api/traffic';

/** Claves de consulta del tráfico. */
export const trafficKeys = {
  sources: ['traffic', 'sources'] as const,
  monitor: (sourceId: string) => ['traffic', 'monitor', sourceId] as const,
};

/** Fuentes publicadas por el servidor. */
export function useSources() {
  return useQuery({ queryKey: trafficKeys.sources, queryFn: fetchSources });
}

/**
 * MONITOR de la fuente elegida.
 *
 * `POST` porque el contrato lo declara así, pero es una lectura: no muta nada y no se reintenta
 * a ciegas (`retry: false`), igual que el resto de operaciones post.
 */
export function useMonitor(sourceId: string | null) {
  return useQuery({
    queryKey: trafficKeys.monitor(sourceId ?? ''),
    queryFn: () => runMonitor(sourceId ?? ''),
    enabled: sourceId !== null,
    retry: false,
  });
}
