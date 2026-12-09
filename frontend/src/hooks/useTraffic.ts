import { useQuery } from '@tanstack/react-query';

import {
  fetchEvidence,
  fetchReplayFrame,
  fetchSources,
  runMonitor,
  type EventEvidence,
  type MonitorResult,
  type MonitorSelection,
  type ReplayFrame,
  type SeenIdentity,
} from '../api/traffic';

/**
 * Claves de consulta del tráfico.
 *
 * Cada clave se deriva de las **identidades** de la selección —fuente publicada, revisión,
 * conmutadores del cálculo—, no del orden en que el operador pulsó: dos consolas que miran la
 * misma fuente y la misma revisión comparten entrada, y cambiar de fuente nunca reutiliza el
 * resultado de otra. La identidad resuelta (huella de la fuente y digest de la revisión) la
 * publica el resultado de MONITOR y se usa para comprobar vigencia, no para escribir la clave:
 * pedirla antes de calcular sería adivinarla.
 */
export const trafficKeys = {
  sources: ['traffic', 'sources'] as const,
  /** Raíz de MONITOR: permite invalidar todos los cálculos sin enumerar selecciones. */
  monitorRoot: ['traffic', 'monitor'] as const,
  monitor: (selection: MonitorSelection | null) =>
    [
      'traffic',
      'monitor',
      selection?.sourceId ?? '',
      selection?.ref ?? '',
      selection?.manifestAgent ?? false,
      selection?.useModel ?? false,
    ] as const,
  /** Evidencia de clasificación de un evento, por selección, evento e identidad del cálculo. */
  evidence: (
    selection: MonitorSelection | null,
    eventId: string | null,
    seen: SeenIdentity | null = null,
  ) =>
    [
      'traffic',
      'evidence',
      selection?.sourceId ?? '',
      selection?.ref ?? '',
      selection?.manifestAgent ?? false,
      selection?.useModel ?? false,
      seen?.sourceFingerprint ?? '',
      seen?.refDigest ?? '',
      eventId ?? '',
    ] as const,
  /**
   * Fotograma del replay: una entrada por instante del reloj **y** por identidad del cálculo.
   *
   * La identidad (`seen`) entra en la clave porque cambia lo que el servidor puede contestar: con
   * el digest viejo contesta `stale`. Sin ella, un fotograma en error seguiría sirviendo su error
   * aunque MONITOR ya hubiera recalculado contra la revisión nueva, y el panel se quedaría clavado
   * en el aviso de obsolescencia.
   */
  replay: (
    selection: MonitorSelection | null,
    position: number,
    speed: number,
    seen: SeenIdentity | null = null,
  ) =>
    [
      'traffic',
      'replay',
      selection?.sourceId ?? '',
      selection?.ref ?? '',
      selection?.manifestAgent ?? false,
      seen?.sourceFingerprint ?? '',
      seen?.refDigest ?? '',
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
 *
 * Conserva el resultado de la selección anterior mientras llega el nuevo (`placeholderData`) para
 * que la tabla no parpadee. `isPlaceholderData` dice exactamente eso, y la vista está obligada a
 * marcarlo: un cálculo de otra selección nunca se presenta como el vigente.
 */
export function useMonitor(selection: MonitorSelection | null) {
  return useQuery<MonitorResult>({
    queryKey: trafficKeys.monitor(selection),
    queryFn: () => runMonitor(selection as MonitorSelection),
    enabled: selection !== null,
    retry: false,
    placeholderData: (previous) => previous,
  });
}

/**
 * Fotograma del replay en un instante del reloj de reproducción.
 *
 * El fotograma lo calcula el servidor: el cliente no reordena ni reinterpreta eventos. Se conserva
 * el fotograma anterior mientras llega el siguiente (`placeholderData`) para que la tabla no
 * parpadee entre segundos, y solo se pide con una fuente seleccionada.
 *
 * `seen` viaja con la petición y entra en la clave: cambia lo que el servidor acepta responder, y
 * lo que el servidor acepta responder. Si la fuente o la revisión cambiaron desde el cálculo, el
 * servidor contesta `stale` y la vista lo dice en vez de pintar un fotograma de otros datos.
 */
export function useReplayFrame(
  selection: MonitorSelection | null,
  position: number,
  speed: number,
  seen: SeenIdentity | null = null,
) {
  return useQuery<ReplayFrame>({
    queryKey: trafficKeys.replay(selection, position, speed, seen),
    queryFn: () => fetchReplayFrame(selection as MonitorSelection, position, speed, seen),
    enabled: selection !== null,
    retry: false,
    placeholderData: (previous) => previous,
  });
}

/**
 * Evidencia de clasificación del evento inspeccionado.
 *
 * La resuelve el servidor para la misma selección con la que se ejecutó MONITOR; `seen` viaja para
 * que conteste `stale` si esa selección ya no es la vigente. Sin `placeholderData`: las distinciones
 * de otro evento no son una aproximación aceptable —se muestra la carga y luego lo que llegue—.
 */
export function useEvidence(
  selection: MonitorSelection | null,
  eventId: string | null,
  seen: SeenIdentity | null = null,
) {
  return useQuery<EventEvidence>({
    queryKey: trafficKeys.evidence(selection, eventId, seen),
    queryFn: () => fetchEvidence(selection as MonitorSelection, eventId as string, seen),
    enabled: selection !== null && eventId !== null,
    retry: false,
  });
}
