/**
 * Arranque del modo simulado en el navegador.
 *
 * Es el único punto que importa MSW, y solo se carga con `import()` dinámico desde `main.tsx`
 * cuando el modo está habilitado en el servidor de desarrollo. El build no lo incluye: la bandera
 * en un build es un error de configuración que `resolveMockMode` rechaza antes de pintar nada, y el
 * service worker lo sirve un middleware de `vite.config.ts` (nunca se copia a `dist/`).
 */

import { setupWorker } from 'msw/browser';

import { handlers, offlineHandler } from './handlers';
import { resolveMockMode } from './mode';
import { resolveMockState, SCENARIOS, type MockStateName } from './scenarios';
import { activateState } from './store';

/** Ruta del worker que publica el middleware de `vite.config.ts`. */
export const MOCK_WORKER_URL = '/mockServiceWorker.js';

export interface MockStartup {
  /** `import.meta.env.VITE_AIGATE_MOCK`. */
  flag: string | undefined;
  /** `import.meta.env.PROD`: activar el mock en producción es un error. */
  production: boolean;
  /** `import.meta.env.VITE_AIGATE_MOCK_STATE`, si se indicó. */
  state?: string | undefined;
}

/**
 * Registra el worker y fija el estado antes de renderizar.
 *
 * Devuelve el estado activo para que el aviso visual pueda nombrarlo. Un estado pedido por
 * `?mock=` no reinicia el servidor: se recarga la página con el parámetro.
 */
export async function enableMocking(environment: MockStartup): Promise<MockStateName> {
  resolveMockMode({ flag: environment.flag, production: environment.production });
  // La variable de entorno manda; si no dice nada, `?mock=` elige el estado.
  const requested = (environment.state ?? '').trim();
  const name = resolveMockState(requested === '' ? stateFromUrl() : requested);
  activateState(name);
  // El estado «error de comunicación» no sirve cuerpos: toda petición falla como un corte.
  const selected =
    SCENARIOS[name].select.transport === 'down' ? [offlineHandler] : handlers;
  await setupWorker(...selected).start({
    serviceWorker: { url: MOCK_WORKER_URL },
    // Un recurso de la propia página (texturas, módulos) no es una petición del contrato: lo sirve
    // el servidor de desarrollo. Todo `/api/v1/**` lo responde un handler, incluido el comodín 501.
    onUnhandledRequest: 'bypass',
    quiet: false,
  });
  return name;
}

/** `?mock=<estado>` permite cambiar de situación sin reiniciar el servidor. */
function stateFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('mock');
}
