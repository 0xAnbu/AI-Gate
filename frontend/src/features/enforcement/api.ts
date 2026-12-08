/**
 * Llamadas tipadas al contrato de enforcement, confirmaciones y journal.
 *
 * Todo el transporte sale de `src/api/client.ts`. Aquí solo se componen rutas y
 * cuerpos y se estrechan las respuestas a las vistas de `./types`.
 *
 * Dos reglas del contrato que se respetan en la forma de esta API:
 *   - consultar (`fetchStatus`) devuelve el último estado conocido y no
 *     reconcilia nada; el refresco es `refreshStatus`, un `POST` explícito;
 *   - un resultado desconocido no se reenvía: se resuelve con
 *     `resolveOperation`, que registra lo observado sin repetir la petición.
 */

import { apiRequest } from '../../api/client';
import { ApiError, ERROR_CODES } from '../../api/errors';
import {
  toConfirmation,
  toJournalView,
  toOperationResponse,
  toStatusView,
  type ConfirmInput,
  type ConfirmationView,
  type JournalView,
  type OperationSummary,
  type PrepareInput,
  type StatusView,
} from './types';

const INVALID = 'La respuesta de la API no respeta el contrato de enforcement.';

/** Último estado conocido del helper (`GET /enforcement/status`). */
export function fetchStatus(signal?: AbortSignal): Promise<StatusView> {
  return apiRequest<unknown>('/enforcement/status', signal ? { signal } : {}).then(toStatusView);
}

/** Consulta el helper ahora mismo (`POST /enforcement/status/refresh`). */
export function refreshStatus(): Promise<StatusView> {
  return apiRequest<unknown>('/enforcement/status/refresh', { method: 'POST' }).then(toStatusView);
}

/** Prepara la petición exacta y la persiste: devuelve su confirmación. */
export async function prepareOperation(input: PrepareInput): Promise<ConfirmationView> {
  const payload = await apiRequest<unknown>('/enforcement/prepare', {
    method: 'POST',
    body: { kind: input.kind, ref: input.ref },
  });
  const confirmation = toConfirmation(payload);
  if (!confirmation) throw new ApiError(ERROR_CODES.invalidResponse, INVALID);
  return confirmation;
}

/** Consume la confirmación: una confirmación equivale a una única petición. */
export async function confirmOperation(input: ConfirmInput): Promise<OperationSummary> {
  const payload = await apiRequest<unknown>('/enforcement/confirm', {
    method: 'POST',
    body: {
      confirmation_id: input.confirmationId,
      acknowledge_removal: input.acknowledgeRemoval,
    },
  });
  const operation = toOperationResponse(payload);
  if (!operation) throw new ApiError(ERROR_CODES.invalidResponse, INVALID);
  return operation;
}

/** Historial de operaciones y las que siguen sin resolver. */
export function fetchOperations(signal?: AbortSignal): Promise<JournalView> {
  return apiRequest<unknown>('/operations', signal ? { signal } : {}).then(toJournalView);
}

/** Una operación concreta del journal. */
export async function fetchOperation(
  operationId: string,
  signal?: AbortSignal,
): Promise<OperationSummary> {
  const payload = await apiRequest<unknown>(
    `/operations/${encodeURIComponent(operationId)}`,
    signal ? { signal } : {},
  );
  const operation = toOperationResponse(payload);
  if (!operation) throw new ApiError(ERROR_CODES.invalidResponse, INVALID);
  return operation;
}

/**
 * Resolución explícita de una operación sin resolver. No reenvía nada: el
 * backend registra el resultado observado y devuelve la operación actualizada.
 */
export async function resolveOperation(operationId: string): Promise<OperationSummary> {
  const payload = await apiRequest<unknown>(
    `/operations/${encodeURIComponent(operationId)}/resolve`,
    { method: 'POST' },
  );
  const operation = toOperationResponse(payload);
  if (!operation) throw new ApiError(ERROR_CODES.invalidResponse, INVALID);
  return operation;
}
