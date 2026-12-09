/**
 * Decisión del modo simulado.
 *
 * El modo se activa a mano con `VITE_AIGATE_MOCK=1` (`npm run dev:mock`) y solo existe en el
 * servidor de desarrollo. En un build la bandera es un **error de configuración**, no un modo: el
 * arranque falla antes de pintar nada, así que un artefacto distribuido nunca puede hablar con
 * datos inventados.
 *
 * La decisión vive aquí, aislada de MSW, para poder probarla sin navegador: este módulo no importa
 * nada, y el bundle de producción puede prescindir de él sin arrastrar la librería de simulación.
 * Los datos simulados **no acreditan enforcement**: solo reproducen la forma del contrato.
 */

export type MockMode = 'disabled' | 'enabled';

export interface MockEnvironment {
  /** Valor de `VITE_AIGATE_MOCK` (`import.meta.env` o el entorno del proceso). */
  readonly flag: string | undefined;
  /** `import.meta.env.PROD` (o el modo de compilación equivalente). */
  readonly production: boolean;
}

/** Error de configuración del modo simulado: se propaga y detiene el arranque. */
export class MockModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MockModeError';
  }
}

const ENABLING: Record<string, true> = { '1': true, true: true, yes: true, on: true };
const DISABLING: Record<string, true> = { '': true, '0': true, false: true, no: true, off: true };

/**
 * Traduce la bandera de entorno a un modo, o falla explicando qué corregir.
 *
 * Un valor no reconocido también falla: dar por bueno un `VITE_AIGATE_MOCK=simulado` silencioso
 * dejaría a la consola hablando con el backend real sin que el operador lo supiera.
 */
export function resolveMockMode(environment: MockEnvironment): MockMode {
  const flag = (environment.flag ?? '').trim().toLowerCase();
  if (DISABLING[flag] === true) return 'disabled';
  if (ENABLING[flag] !== true) {
    throw new MockModeError(
      `VITE_AIGATE_MOCK="${environment.flag}" no es un valor reconocido: usa 1 para activar el modo simulado o déjalo sin definir.`,
    );
  }
  if (environment.production) {
    throw new MockModeError(
      'El modo simulado no se compila en producción: quita VITE_AIGATE_MOCK del build y usa `npm run dev:mock` para desarrollar sin backend.',
    );
  }
  return 'enabled';
}
