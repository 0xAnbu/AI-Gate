/**
 * Sesión local y token CSRF.
 *
 * `GET /api/v1/session` emite la cookie `aigate_session` (HttpOnly, SameSite
 * Strict) y devuelve el token CSRF que la acompaña. Toda mutación debe enviar
 * ese token en la cabecera que indique el propio backend (`csrf_header`), sin
 * que el frontend la adivine.
 *
 * El token se guarda en memoria del módulo: nunca en `localStorage`, nunca en
 * una URL. Si el backend rechaza el token (`csrf_invalid`), se descarta y se
 * renueva una sola vez.
 */

import type { components } from './generated/schema';

export type SessionResponse = components['schemas']['SessionResponse'];

export interface Session {
  /** Cookie de sesión esperada (`aigate_session`). Informativo: el navegador la gestiona. */
  cookieName: string;
  /** Token HMAC de la sesión. */
  token: string;
  /** Cabecera HTTP que el backend exige para mutaciones. */
  header: string;
}

let current: Session | null = null;
let pending: Promise<Session> | null = null;

/** Token vigente, si ya se ha pedido la sesión. */
export function currentSession(): Session | null {
  return current;
}

/** Olvida la sesión (tras un `csrf_invalid`, o al cerrar la aplicación). */
export function resetSession(): void {
  current = null;
  pending = null;
}

/**
 * Pide una sesión nueva al backend. Las llamadas concurrentes comparten una
 * sola petición: no se emiten sesiones de más ni se pisan tokens válidos.
 */
export async function bootstrapSession(
  request: (
    path: string,
    init?: { method?: string; signal?: AbortSignal },
  ) => Promise<SessionResponse>,
  options: { force?: boolean; signal?: AbortSignal } = {},
): Promise<Session> {
  if (options.force) resetSession();
  if (current) return current;
  if (!pending) {
    pending = request('/session', options.signal ? { signal: options.signal } : {}).then(
      (response) => {
        const session: Session = {
          cookieName: response.session_cookie,
          token: response.csrf_token,
          header: response.csrf_header,
        };
        current = session;
        return session;
      },
    );
    pending.catch(() => {
      pending = null;
    });
  }
  try {
    return await pending;
  } catch (error) {
    pending = null;
    throw error;
  }
}
