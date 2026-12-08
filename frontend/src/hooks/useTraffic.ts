import { useQuery } from '@tanstack/react-query';

import {
  fetchReplayFrame,
  fetchSources,
  runMonitor,
  type MonitorResult,
  type MonitorSelection,
  type ReplayFrame,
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
  /** Fotograma del replay: una entrada por instante del reloj de reproducción. */
  replay: (selection: MonitorSelection | null, position: number, speed: number) =>
    [
      'traffic',
      'replay',
      selection?.sourceId ?? '',
      selection?.ref ?? '',
      selection?.manifestAgent ?? false,
      position,
      speed,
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
/**
 * Fotograma del replay en un instante del reloj de reproducción.
 *
 * El fotograma lo calcula el servidor: el cliente no reordena ni reinterpreta eventos. Se conserva
 * el fotograma anterior mientras llega el siguiente (`placeholderData`) para que la tabla no
 * parpadee entre segundos, y solo se pide con una fuente seleccionada.
 */
export function useReplayFrame(
  selection: MonitorSelection | null,
  position: number,
  speed: number,
) {
  return useQuery<ReplayFrame>({
    queryKey: trafficKeys.replay(selection, position, speed),
    queryFn: () => fetchReplayFrame(selection as MonitorSelection, position, speed),
    enabled: selection !== null,
    retry: false,
    placeholderData: (previous) => previous,
  });
}

export function useMonitor(selection: MonitorSelection | null) {
  return useQuery<MonitorResult>({
    queryKey: trafficKeys.monitor(selection),
    queryFn: () => runMonitor(selection as MonitorSelection),
    enabled: selection !== null,
    retry: false,
  });
}
