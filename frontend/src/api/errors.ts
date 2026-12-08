/**
 * Contrato de error de la API local.
 *
 * El backend responde SIEMPRE `{ "error": { code, message, fields, details } }`
 * (`src/aigate/api/errors.py`). El código es estable y traducible; `fields`
 * identifica los campos que el operador debe corregir. Ningún endpoint declara
 * este cuerpo en el OpenAPI, así que el tipo se replica aquí — si el backend
 * cambia la forma del error, cambia este archivo (y sus pruebas).
 */

export interface ApiErrorPayload {
  /** Código estable: `host_not_allowed`, `csrf_invalid`, `validation_failed`, … */
  code: string;
  /** Mensaje accionable para el operador. */
  message: string;
  /** Campo → explicación. Presente en errores de validación. */
  fields?: Record<string, string>;
  /** Detalles seguros adicionales. */
  details?: Record<string, string>;
}

export interface ApiErrorBody {
  error: ApiErrorPayload;
}

/** Error de transporte/contrato, con el código y los campos del backend. */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly fields: Record<string, string>;
  readonly details: Record<string, string>;

  constructor(
    code: string,
    message: string,
    options: {
      status?: number;
      fields?: Record<string, string> | undefined;
      details?: Record<string, string> | undefined;
    } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = options.status ?? 0;
    this.fields = options.fields ?? {};
    this.details = options.details ?? {};
  }

  /** ¿El error identifica un campo concreto? */
  hasFields(): boolean {
    return Object.keys(this.fields).length > 0;
  }
}

/** Códigos que el frontend reconoce sin leer el mensaje. */
export const ERROR_CODES = {
  network: 'network_error',
  invalidResponse: 'invalid_response',
  csrf: 'csrf_invalid',
  hostNotAllowed: 'host_not_allowed',
  originNotAllowed: 'origin_not_allowed',
  validation: 'validation_failed',
  notFound: 'not_found',
} as const;

/** Solo las entradas con valor de texto; el contrato no admite otra cosa. */
function asRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  );
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** ¿El cuerpo recibido respeta `{ error: { code, message } }`? */
export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (!value || typeof value !== 'object' || !('error' in value)) return false;
  const payload = value.error;
  if (!payload || typeof payload !== 'object' || !('code' in payload) || !('message' in payload)) {
    return false;
  }
  return (
    typeof payload.code === 'string' &&
    payload.code.length > 0 &&
    typeof payload.message === 'string'
  );
}

/** Traduce un cuerpo de error del contrato a `ApiError`. */
export function apiErrorFromBody(body: ApiErrorBody, status: number): ApiError {
  return new ApiError(body.error.code, body.error.message, {
    status,
    fields: asRecord(body.error.fields),
    details: asRecord(body.error.details),
  });
}

/** Cualquier fallo → `ApiError`, conservando código y campos cuando los hay. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof Error) {
    return new ApiError(ERROR_CODES.network, error.message || 'Fallo de comunicación local.');
  }
  return new ApiError(ERROR_CODES.network, 'Fallo de comunicación local.');
}

/** Forma que consumen `ErrorMessage` y las páginas: mensaje + código + campos. */
export interface ErrorDescription {
  message: string;
  code: string;
  fields?: Record<string, string>;
}

/** Describe un fallo arbitrario sin exponer objetos internos a los componentes. */
export function describeError(error: unknown): ErrorDescription {
  const apiError = toApiError(error);
  return {
    message: apiError.message,
    code: apiError.code,
    ...(apiError.hasFields() ? { fields: apiError.fields } : {}),
  };
}
