/** Transporte del contrato de verificación: lanzar y leer evidencias. */

import { apiRequest } from '../../api/client';
import { ApiError, ERROR_CODES } from '../../api/errors';
import {
  toEvidenceCollection,
  toEvidenceResponse,
  type EvidenceCollection,
  type EvidenceSummary,
} from './types';

const INVALID = 'La respuesta de la API no respeta el contrato de verificación.';

/** Evidencias registradas, con su vigencia declarada por el backend. */
export function fetchEvidence(signal?: AbortSignal): Promise<EvidenceCollection> {
  return apiRequest<unknown>('/verification/evidence', signal ? { signal } : {}).then(
    toEvidenceCollection,
  );
}

/**
 * Verificación independiente: acto explícito del operador que ejecuta las sondas
 * del laboratorio y guarda evidencia. El `201` no afirma nada por sí mismo: el
 * veredicto viaja en el cuerpo y puede ser «no verificado».
 */
export async function runVerification(): Promise<EvidenceSummary> {
  const payload = await apiRequest<unknown>('/verification', { method: 'POST' });
  const evidence = toEvidenceResponse(payload);
  if (!evidence) throw new ApiError(ERROR_CODES.invalidResponse, INVALID);
  return evidence;
}
