/** Endpoints de sistema: salud y capacidades (solo lectura). */

import { apiGet } from './client';
import type { CapabilitiesResponse, HealthResponse } from './types';

/** Identidad y vitalidad de la instancia que responde. */
export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return apiGet<HealthResponse>('/system/health', signal);
}

/** Qué puede hacer esta máquina ahora mismo, con los cinco estados del mandato. */
export function fetchCapabilities(signal?: AbortSignal): Promise<CapabilitiesResponse> {
  return apiGet<CapabilitiesResponse>('/system/capabilities', signal);
}
