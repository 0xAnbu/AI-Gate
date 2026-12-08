import { useQuery } from '@tanstack/react-query';

import {
  fetchSources,
  runMonitor,
  type MonitorResult,
  type MonitorSelection,
} from '../api/traffic';

/** Claves de consulta del tráfico. */
export const trafficKeys = {
  sources: ['traffic', 'sources'] as const,
  monitor: (selection: MonitorSelection | null) =>
    [
      'traffic',
      'monitor',
      selection?.sourceId ?? '',
      selection?.ref ?? '',
      selection?.manifestAgent ?? false,
      selection?.useModel ?? false,
    ] as const,
};

/** Fuentes publicadas por el servidor. */
export function useSources() {
  return useQuery({ queryKey: trafficKeys.sources, queryFn: fetchSources });
}

/**
 * MONITOR de la selección vigente.
 *
 * `POST` porque el contrato lo declara así, pero es una lectura: no muta nada y no se reintenta
 * a ciegas (`retry: false`), igual que el resto de operaciones post.
 */
export function useMonitor(selection: MonitorSelection | null) {
  return useQuery<MonitorResult>({
    queryKey: trafficKeys.monitor(selection),
    queryFn: () => runMonitor(selection as MonitorSelection),
    enabled: selection !== null,
    retry: false,
  });
}
