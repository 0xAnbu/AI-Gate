/**
 * Arranque del modo simulado en el navegador.
 *
 * Este módulo es el único punto que importa MSW, y solo se carga con
 * `import()` dinámico desde `main.tsx` cuando el modo está habilitado en el
 * servidor de desarrollo. El build de producción no lo incluye: la bandera en un
 * build es un error de configuración que `resolveMockMode` rechaza antes de
 * pintar nada.
 *
 * El service worker lo sirve el propio servidor de desarrollo (`vite.config.ts`)
 * desde `node_modules/msw`; nunca se copia a `dist/`, así que el artefacto
 * distribuido no puede activar datos simulados.
 */

import { setupWorker } from 'msw/browser';

import { handlers } from './handlers';
import { resolveMockMode } from './mode';
import { resolveScenarioName, type ScenarioName } from './scenarios';
import { resetMockState } from './state';

/** Ruta del worker que publica el middleware de `vite.config.ts`. */
export const MOCK_WORKER_URL = '/mockServiceWorker.js';

export interface MockStartup {
  /** `import.meta.env.VITE_AIGATE_MOCK`. */
  flag: string | undefined;
  /** `import.meta.env.PROD`: activar el mock en producción es un error. */
  production: boolean;
  /** `import.meta.env.VITE_AIGATE_MOCK_SCENARIO`, si se indicó. */
  scenario?: string | undefined;
}

const worker = setupWorker(...handlers);

let started = false;

/**
 * Registra el worker y deja el escenario sembrado antes de renderizar.
 *
 * Devuelve el escenario activo para que el indicador visual pueda nombrarlo.
 * `onUnhandledRequest: 'bypass'` solo alcanza a recursos de la propia página: las
 * rutas del contrato las responde siempre un handler (incluida la red de
 * seguridad del final de `handlers.ts`), así que el modo simulado no puede
 * reenviar una operación al backend real.
 */
export async function enableMocking(environment: MockStartup): Promise<ScenarioName> {
  resolveMockMode({ flag: environment.flag, production: environment.production });
  // La variable de entorno manda; si no dice nada, `?mock=` elige el escenario.
  const requested = (environment.scenario ?? '').trim();
  const scenario = resolveScenarioName(requested === '' ? scenarioFromUrl() : requested);
  resetMockState(scenario);
  if (!started) {
    await worker.start({
      serviceWorker: { url: MOCK_WORKER_URL },
      onUnhandledFrame: 'bypass',
      quiet: false,
    });
    started = true;
  }
  return scenario;
}

/** `?mock=<escenario>` permite cambiar de situación sin reiniciar el servidor. */
function scenarioFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('mock');
}
