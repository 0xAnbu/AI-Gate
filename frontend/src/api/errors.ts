/**
 * Errores del contrato HTTP local (`src/aigate/api/errors.py`).
 *
 * El backend publica siempre `{"error": {"code", "message", "fields?", "details?"}}` con un
 * código estable: la interfaz traduce por `code`, nunca por el texto.
 */
export interface ApiErrorBody {
  code: string;
  message: string;
  fields?: Record<string, string>;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly fields: Record<string, string>;

  constructor(body: ApiErrorBody, status: number) {
    super(body.message);
    this.name = 'ApiError';
    this.code = body.code;
    this.status = status;
    this.fields = body.fields ?? {};
  }
}

/** Motivo legible de un fallo de red: no hay respuesta del contrato que traducir. */
export const NETWORK_MESSAGE =
  'No se pudo contactar con la API local: comprueba que el servidor de AIGate está en marcha.';

/** Cuerpo de error del contrato, o `null` si el objeto recibido no lo es. */
function errorBody(value: unknown): ApiErrorBody | null {
  if (typeof value !== 'object' || value === null || !('error' in value)) return null;
  const error = value.error;
  if (typeof error !== 'object' || error === null) return null;
  if (!('code' in error) || !('message' in error)) return null;
  if (typeof error.code !== 'string' || typeof error.message !== 'string') return null;

  const body: ApiErrorBody = { code: error.code, message: error.message };
  if ('fields' in error && typeof error.fields === 'object' && error.fields !== null) {
    const fields: Record<string, string> = {};
    for (const [name, text] of Object.entries(error.fields)) {
      if (typeof text === 'string') fields[name] = text;
    }
    body.fields = fields;
  }
  return body;
}

/** `ApiError` a partir del cuerpo recibido; cuerpo desconocido → código por estado HTTP. */
export function apiErrorFrom(payload: unknown, status: number, fallback: string): ApiError {
  const body = errorBody(payload);
  return body === null
    ? new ApiError({ code: `http_${status}`, message: fallback }, status)
    : new ApiError(body, status);
}
