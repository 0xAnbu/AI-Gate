/**
 * Llamadas tipadas al contrato de tráfico.
 *
 * Todo el transporte sale de `src/api/client.ts`, subida multipart incluida
 * (`apiRequest` respeta un cuerpo `FormData` y deja el `content-type` al
 * navegador). Aquí solo se componen rutas, cuerpos y el estrechado de la
 * respuesta a las vistas de `./types`.
 *
 * Ningún parámetro del navegador elige rutas del sistema: la fuente es el `id`
 * que publicó `GET /sources` y el servidor la revalida contra sus directorios
 * fijos.
 */

import { apiRequest, type RequestOptions } from '../../api/client';
import { ApiError, ERROR_CODES } from '../../api/errors';
import {
  toEvidenceReport,
  toMonitorResult,
  toReplayView,
  toSource,
  toSourceList,
  type EvidenceReport,
  type MonitorResult,
  type ReplayView,
  type TrafficSource,
} from './types';

/** Tope y sufijos que declara el backend (`UPLOAD_MAX_BYTES`/`UPLOAD_SUFFIXES`). */
export const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
export const UPLOAD_SUFFIXES = ['.json', '.jsonl', '.yaml', '.yml'] as const;

/** Fuentes que el servidor declara ahora mismo. */
export async function fetchSources(signal?: AbortSignal): Promise<TrafficSource[]> {
  return toSourceList(await apiRequest<unknown>('/sources', signal ? { signal } : {}));
}

export interface MonitorRequest {
  sourceId: string;
  /** Referencia de revisión publicada por el backend (`head`, un `rNNNN` o `draft`). */
  ref: string;
}

/** MONITOR sobre una fuente publicada: solo evaluación, sin efectos de red. */
export async function monitorTraffic(
  request: MonitorRequest,
  signal?: AbortSignal,
): Promise<MonitorResult> {
  const options: RequestOptions = {
    method: 'POST',
    body: { source_id: request.sourceId, ref: request.ref },
    ...(signal ? { signal } : {}),
  };
  return toMonitorResult(await apiRequest<unknown>('/traffic/monitor', options));
}

/** Evidencias de clasificación de un evento, resueltas en backend. */
export async function fetchEvidence(
  sourceId: string,
  eventId: string,
  signal?: AbortSignal,
): Promise<EvidenceReport> {
  const query = new URLSearchParams({ source_id: sourceId, event_id: eventId });
  const payload = await apiRequest<unknown>(
    `/traffic/evidence?${query.toString()}`,
    signal ? { signal } : {},
  );
  return toEvidenceReport(payload);
}

export interface ReplayRequest {
  sourceId: string;
  /** Fracción de la línea temporal que se pide al backend. */
  offset: number;
  speed: number;
}

/** Posición y fotograma de reproducción: el backend decide qué es visible. */
export async function fetchReplay(
  request: ReplayRequest,
  signal?: AbortSignal,
): Promise<ReplayView> {
  const query = new URLSearchParams({
    source_id: request.sourceId,
    offset: String(request.offset),
    speed: String(request.speed),
  });
  const payload = await apiRequest<unknown>(
    `/traffic/replay?${query.toString()}`,
    signal ? { signal } : {},
  );
  return toReplayView(payload);
}

/**
 * Sube eventos E6. El límite y el formato los vuelve a comprobar el servidor:
 * la validación del navegador solo evita un viaje inútil. El nombre del campo
 * (`file`) es parte del contrato multipart.
 */
export async function uploadSource(file: File, signal?: AbortSignal): Promise<TrafficSource> {
  const form = new FormData();
  form.append('file', file, file.name);
  const options: RequestOptions = { method: 'POST', body: form, ...(signal ? { signal } : {}) };
  const source = toSource(await apiRequest<unknown>('/sources/upload', options));
  if (!source) {
    throw new ApiError(
      ERROR_CODES.invalidResponse,
      'La fuente aceptada no respeta el contrato de `/sources`.',
    );
  }
  return source;
}
