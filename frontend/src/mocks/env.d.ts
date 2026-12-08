/**
 * Variables de entorno del modo simulado.
 *
 * Se declaran aquí y no en `src/vite-env.d.ts` porque solo las usa `src/mocks/**`:
 * el resto de la aplicación nunca decide si hay datos simulados.
 */
interface ImportMetaEnv {
  /** `1` activa MSW antes de renderizar (`npm run dev:mock`). */
  readonly VITE_AIGATE_MOCK?: string;
  /** Escenario inicial: `baseline`, `empty`, `windows`, `degraded` u `offline`. */
  readonly VITE_AIGATE_MOCK_SCENARIO?: string;
}
