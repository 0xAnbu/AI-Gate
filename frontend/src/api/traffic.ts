import { getJson, postJson } from './client';
import type { components } from './generated/schema';
import { counts, isRecord, numberOf, text } from './narrow';

export type SourceOut = components['schemas']['SourceOut'];
export type MonitorOut = components['schemas']['MonitorOut'];

/**
 * Resumen de una ejecución de MONITOR.
 *
 * `MonitorOut` declara `events`, `actions` y `revision` como propiedades adicionales (el motor
 * las publica: `src/aigate/policy/engine.py:544-554`), así que el contrato no las tipa. Se
 * leen con el analizador de aquí y quedan registradas como hueco del contrato en la evidencia.
 *
 * `decisions` es el recuento de eventos evaluados que el servidor devolvió: sin filtros de
 * cliente coincide con `events`, y con filtros es «N de M».
 */
export interface MonitorSummary {
  events: number;
  actions: Record<string, number>;
  revision: string | null;
  decisions: number;
}

export function summariseMonitor(result: MonitorOut): MonitorSummary {
  const view: unknown = result;
  const extras = isRecord(view) ? view : {};
  const decisions = Array.isArray(result.decisions) ? result.decisions.length : 0;
  return {
    events: numberOf(extras.events) ?? decisions,
    actions: counts(extras.actions),
    revision: text(extras.revision) || null,
    decisions,
  };
}

/** Fuentes que el servidor publica (`GET /sources`); ninguna ruta la elige el cliente. */
export function fetchSources(): Promise<SourceOut[]> {
  return getJson<SourceOut[]>('/sources');
}

/** MONITOR sobre una fuente publicada. Sin efectos de red: solo evaluación. */
export function runMonitor(sourceId: string): Promise<MonitorOut> {
  return postJson<MonitorOut>('/traffic/monitor', { source_id: sourceId });
}
