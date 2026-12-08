/**
 * Enlaces React Query con el contrato de tráfico.
 *
 * Las claves incluyen siempre la identidad de la fuente (el `id` publicado por
 * `/sources`) y, cuando la petición la lleva, la `ref`: dos monitorizaciones de
 * fuentes o revisiones distintas nunca comparten caché. Los componentes no
 * consultan nada por su cuenta; reciben las vistas ya tipadas por props.
 */

import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import {
  fetchEvidence,
  fetchReplay,
  fetchSources,
  monitorTraffic,
  uploadSource,
  type MonitorRequest,
  type ReplayRequest,
} from '../api';
import type { EvidenceReport, MonitorResult, ReplayView, TrafficSource } from '../types';

const SOURCES_KEY = ['traffic', 'sources'] as const;

export const sourcesQueryOptions = () =>
  queryOptions({
    queryKey: SOURCES_KEY,
    queryFn: ({ signal }) => fetchSources(signal),
    staleTime: 10_000,
  });

/** Fuentes publicadas por el servidor. */
export function useSources(): UseQueryResult<TrafficSource[]> {
  return useQuery(sourcesQueryOptions());
}

/** Subida de eventos E6: al aceptarse, la lista de fuentes se vuelve a leer. */
export function useUploadSource() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => uploadSource(file),
    onSuccess: () => client.invalidateQueries({ queryKey: SOURCES_KEY }),
  });
}

/**
 * MONITOR de una fuente publicada. `request === null` significa «todavía no se
 * ha pedido nada»: la consulta está deshabilitada, no simulada.
 */
export function useTrafficMonitor(request: MonitorRequest | null): UseQueryResult<MonitorResult> {
  return useQuery(
    queryOptions({
      queryKey: ['traffic', 'monitor', request?.sourceId ?? null, request?.ref ?? null],
      queryFn: ({ signal }) => monitorTraffic(request as MonitorRequest, signal),
      enabled: request !== null,
      // La respuesta lleva su propia identidad de cálculo (huella + ref): con la
      // misma fuente y la misma ref no hace falta volver a pedirla.
      staleTime: 60_000,
    }),
  );
}

/** Evidencias de un evento; se piden solo cuando hay evento seleccionado. */
export function useTrafficEvidence(
  sourceId: string | null,
  eventId: string | null,
): UseQueryResult<EvidenceReport> {
  return useQuery(
    queryOptions({
      queryKey: ['traffic', 'evidence', sourceId, eventId],
      queryFn: ({ signal }) => fetchEvidence(sourceId as string, eventId as string, signal),
      enabled: sourceId !== null && eventId !== null,
      staleTime: 60_000,
    }),
  );
}

/** Fotograma de reproducción para una fuente, posición y velocidad dadas. */
export function useTrafficReplay(request: ReplayRequest | null): UseQueryResult<ReplayView> {
  return useQuery(
    queryOptions({
      queryKey: ['traffic', 'replay', request?.sourceId ?? null, request?.offset, request?.speed],
      queryFn: ({ signal }) => fetchReplay(request as ReplayRequest, signal),
      enabled: request !== null,
      staleTime: 0,
    }),
  );
}
