/**
 * Cliente HTTP del contrato `/api/v1`.
 *
 * Responsabilidades, y ninguna más:
 *   - resolver la URL base (`VITE_API_BASE_URL` o el proxy de desarrollo);
 *   - enviar la cookie de sesión (`credentials: 'include'`);
 *   - adjuntar `x-aigate-csrf` en toda mutación, tomando el nombre de cabecera
 *     que anuncia `GET /api/v1/session`;
 *   - traducir `{ error: { code, message, fields } }` a `ApiError`;
 *   - renovar la sesión una vez si el backend responde `csrf_invalid`.
 *
 * No conoce React, no conoce rutas de la aplicación y no interpreta el
 * significado de los datos: solo tipos derivados del OpenAPI.
 */

import type { components } from './generated/schema';
import { ApiError, ERROR_CODES, apiErrorFromBody, isApiErrorBody } from './errors';
import { bootstrapSession, currentSession, resetSession } from './session';

export type SessionResponse = components['schemas']['SessionResponse'];

const FALLBACK_BASE = '/api/v1';
const MUTATING_METHODS: Record<string, true> = {
  POST: true,
  PUT: true,
  PATCH: true,
  DELETE: true,
};

let baseUrl = normalizeBase(import.meta.env.VITE_API_BASE_URL);

/** URL base efectiva del contrato (útil en diagnósticos y pruebas). */
export function apiBaseUrl(): string {
  return baseUrl;
}

/** Cambia la URL base en tiempo de ejecución (pruebas e integración con el backend). */
export function setApiBaseUrl(value: string | undefined): void {
  baseUrl = normalizeBase(value);
  resetSession();
}

function normalizeBase(value: string | undefined): string {
  const candidate = value?.trim() || FALLBACK_BASE;
  return candidate.replace(/\/+$/, '');
}

/** Compone la URL absoluta o relativa de un endpoint del contrato. */
export function apiUrl(path: string): string {
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${baseUrl}${suffix}`;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Sesión ya obtenida, para no repetir el bootstrap en pruebas. */
  session?: { token: string; header: string } | null;
}

async function rawFetch(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(apiUrl(path), init);
  } catch (error) {
    throw new ApiError(
      ERROR_CODES.network,
      'No se pudo contactar con la API local. Comprueba que el servidor de AIGate está en marcha.',
      { details: { cause: error instanceof Error ? error.message : String(error) } },
    );
  }
}

async function readJson(response: Response): Promise<unknown> {
  if (response.status === 204) return undefined;
  const text = await response.text();
  if (text.trim() === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError(
      ERROR_CODES.invalidResponse,
      'La API respondió con un cuerpo que no es JSON.',
      { status: response.status },
    );
  }
}

/** Petición tipada. Normaliza errores del contrato y aplica el token CSRF. */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const mutating = MUTATING_METHODS[method] === true;
  const headers: Record<string, string> = { accept: 'application/json', ...options.headers };
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
  // El navegador fija el boundary del multipart: aquí no se serializa ni se declara tipo.
  if (options.body !== undefined && !isForm) headers['content-type'] = 'application/json';
  if (mutating) {
    const session =
      options.session ??
      currentSession() ??
      (await bootstrapSession((sessionPath, init) => sessionFetch(sessionPath, init)));
    headers[session.header] = session.token;
  }

  const send = (extraHeaders: Record<string, string>): Promise<Response> =>
    rawFetch(path, {
      method,
      headers: { ...headers, ...extraHeaders },
      credentials: 'include',
      ...(options.body !== undefined
        ? { body: isForm ? (options.body as FormData) : JSON.stringify(options.body) }
        : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });

  let response = await send({});
  let payload = await readJson(response);

  // El token caducó o la sesión se reinició en el servidor: una sola renovación.
  if (
    mutating &&
    response.status === 403 &&
    isApiErrorBody(payload) &&
    payload.error.code === ERROR_CODES.csrf
  ) {
    resetSession();
    const renewed = await bootstrapSession((sessionPath, init) => sessionFetch(sessionPath, init), {
      force: true,
    });
    response = await send({ [renewed.header]: renewed.token });
    payload = await readJson(response);
  }

  if (!response.ok) {
    if (isApiErrorBody(payload)) throw apiErrorFromBody(payload, response.status);
    throw new ApiError(
      response.status === 404 ? ERROR_CODES.notFound : ERROR_CODES.invalidResponse,
      `La API respondió ${response.status} ${response.statusText || ''}`.trim(),
      { status: response.status },
    );
  }

  return payload as T;
}

/** Lectura del contrato de sesión; separada para no recursar en `apiRequest`. */
async function sessionFetch(
  path: string,
  init: { signal?: AbortSignal } = {},
): Promise<SessionResponse> {
  const response = await rawFetch(path, {
    method: 'GET',
    headers: { accept: 'application/json' },
    credentials: 'include',
    ...(init.signal ? { signal: init.signal } : {}),
  });
  const payload = await readJson(response);
  if (!response.ok) {
    if (isApiErrorBody(payload)) throw apiErrorFromBody(payload, response.status);
    throw new ApiError(ERROR_CODES.invalidResponse, 'No se pudo abrir la sesión local.', {
      status: response.status,
    });
  }
  if (!payload || typeof payload !== 'object' || !isSessionResponse(payload)) {
    throw new ApiError(
      ERROR_CODES.invalidResponse,
      'La respuesta de sesión no respeta el contrato.',
      { status: response.status },
    );
  }
  return payload;
}

function isSessionResponse(value: object): value is SessionResponse {
  return (
    'session_cookie' in value &&
    typeof value.session_cookie === 'string' &&
    'csrf_token' in value &&
    typeof value.csrf_token === 'string' &&
    'csrf_header' in value &&
    typeof value.csrf_header === 'string'
  );
}

/** GET tipado. */
export function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  return apiRequest<T>(path, signal ? { signal } : {});
}

/**
 * Asegura la sesión local (cookie + token CSRF) antes de la primera mutación.
 * Un fallo se propaga: quien arranca la consola decide si es bloqueante.
 */
export function ensureSession(): Promise<{ token: string; header: string }> {
  return bootstrapSession((sessionPath, init) => sessionFetch(sessionPath, init));
}
