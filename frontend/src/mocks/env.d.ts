/**
 * Variables de entorno del modo simulado.
 *
 * Se declaran aquí y no en `vite-env.d.ts` porque solo las usa `src/mocks/**`: el resto de la
 * aplicación nunca decide si hay datos simulados.
 */
interface ImportMetaEnv {
  /** `1` activa MSW antes de renderizar (`npm run dev:mock`). */
  readonly VITE_AIGATE_MOCK?: string;
  /** Estado inicial, uno de `MOCK_STATE_NAMES` (`src/mocks/scenarios.ts`). */
  readonly VITE_AIGATE_MOCK_STATE?: string;
}
