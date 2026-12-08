/** Transporte del contexto de ejecución: una sola lectura tipada. */

import { apiRequest } from '../../api/client';
import { toExecutionView, type ExecutionView } from './types';

/** Identidad del contexto de ejecución observada ahora (`GET /execution/status`). */
export function fetchExecutionStatus(signal?: AbortSignal): Promise<ExecutionView> {
  return apiRequest<unknown>('/execution/status', signal ? { signal } : {}).then(toExecutionView);
}
