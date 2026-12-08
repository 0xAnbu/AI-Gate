/**
 * Llamadas tipadas al contrato de simulación.
 *
 * `POST /simulation` no aplica nada: devuelve la validación del borrador, su
 * plan y —si se indica una fuente— el impacto observado sobre esos eventos.
 * La fuente se elige entre las que el servidor publica en `/sources`; nunca se
 * compone una ruta ni un identificador por cuenta del navegador.
 */

import { apiGet, apiRequest } from '../../api/client';
import { isRecord, text } from '../rules/types';
import {
  toSimulationResult,
  type SimulationOptions,
  type SimulationResult,
  type SimulationSource,
} from './types';

/** Fuentes que el servidor declara; una entrada sin `id` se descarta. */
export async function fetchSimulationSources(signal?: AbortSignal): Promise<SimulationSource[]> {
  const payload = await apiGet<unknown>('/sources', signal);
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((item) => {
    if (!isRecord(item)) return [];
    const id = text(item.id);
    if (!id) return [];
    return [{ id, label: text(item.label) ?? id }];
  });
}

/** SIMULATE del borrador frente a `base`; con `sourceId` incluye impacto empírico. */
export async function runSimulation(
  options: SimulationOptions,
  signal?: AbortSignal,
): Promise<SimulationResult> {
  const payload = await apiRequest<unknown>('/simulation', {
    method: 'POST',
    body: {
      base: options.base,
      source_id: options.sourceId,
      use_model: options.useModel,
      manifest_agent: options.manifestAgent,
    },
    ...(signal ? { signal } : {}),
  });
  return toSimulationResult(payload);
}
