import { ApiError, NETWORK_MESSAGE, apiErrorFrom } from './errors';
import type { components } from './generated/schema';

/** Prefijo único del contrato. La consola se sirve desde el mismo origen que la API. */
const API_PREFIX = '/api/v1';

export type SessionResponse = components['schemas']['SessionResponse'];

interface Credentials {
  readonly token: string;
  readonly header: string;
  /** Nombre de la cookie de sesión que emitió el contrato; nunca su valor. */
  readonly cookie: string;
}

let credentials: Credentials | null = null;
let pending: Promise<Credentials> | null = null;

/**
 * Sesión local y testigo CSRF.
 *
 * El contrato exige el testigo en **toda** mutación (contesta `csrf_invalid` si falta) y lo
 * emite `GET /session`, que además deja la cookie de sesión. Se pide una vez y se reutiliza.
 * Un testigo rechazado se olvida para que la siguiente acción lo renueve; la mutación rechazada
 * **no** se reintenta sola: se informa del fallo y el operador decide.
 */
export function ensureSession(): Promise<Credentials> {
  if (credentials !== null) return Promise.resolve(credentials);
  pending ??= requestJson<SessionResponse>('/session')
    .then((session) => {
      credentials = {
        token: session.csrf_token,
        header: session.csrf_header,
        cookie: session.session_cookie,
      };
      return credentials;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** Olvida el testigo: la próxima mutación pedirá una sesión nueva. */
export function forgetSession(): void {
  credentials = null;
}

/**
 * Petición JSON al contrato local.
 *
 * Dos decisiones deliberadas:
 *
 * - `credentials: 'same-origin'` siempre: la sesión local viaja en cookie y su testigo CSRF es
 *   obligatorio para toda mutación;
 * - un fallo de red se convierte en `ApiError` con código `network`, para que la interfaz
 *   distinga «la API no responde» de «la API rechazó la operación» sin mirar mensajes.
 *
 * @param path Ruta relativa al prefijo, por ejemplo `/system/health`.
 */
export async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_PREFIX}${path}`, {
      credentials: 'same-origin',
      ...init,
      headers: { accept: 'application/json', ...init?.headers },
    });
  } catch {
    throw new ApiError({ code: 'network', message: NETWORK_MESSAGE }, 0);
  }

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    throw apiErrorFrom(body, response.status, `La API respondió ${response.status}.`);
  }

  // Frontera del contrato: el tipo lo garantiza el esquema publicado, no una comprobación en
  // tiempo de ejecución. Las rutas que el contrato declara sin esquema pasan por un analizador
  // propio (`src/api/system.ts`, `src/api/traffic.ts`).
  return (await response.json()) as T;
}

/** `GET` tipado. */
export function getJson<T>(path: string): Promise<T> {
  return requestJson<T>(path);
}

/** `POST` tipado con cuerpo JSON y testigo CSRF de la sesión local. */
export async function postJson<T>(path: string, body: unknown): Promise<T> {
  const session = await ensureSession();
  try {
    return await requestJson<T>(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [session.header]: session.token },
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'csrf_invalid') forgetSession();
    throw error;
  }
}

/**
 * `POST` de un formulario multipart con el mismo testigo CSRF.
 *
 * La carga de eventos viaja como `multipart/form-data` (el contrato la declara así), y el
 * `content-type` lo pone el navegador con su `boundary`: fijarlo a mano rompería la petición.
 */
export async function postForm<T>(path: string, form: FormData): Promise<T> {
  const session = await ensureSession();
  try {
    return await requestJson<T>(path, {
      method: 'POST',
      headers: { [session.header]: session.token },
      body: form,
    });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'csrf_invalid') forgetSession();
    throw error;
  }
}
