import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

import { resolveMockMode } from './src/mocks/mode';

/**
 * El frontend consume el contrato HTTP local en `/api/v1` a través del proxy del
 * servidor de desarrollo: así el navegador ve un único origen (127.0.0.1:5173),
 * la cookie de sesión `aigate_session` y el `Origin` que exige la API coinciden,
 * y no hace falta CORS en el backend.
 *
 * `changeOrigin: false` es deliberado: la API solo atiende nombres locales
 * (`Host`), así que se reenvía el host original en lugar de reescribirlo.
 */
const API_TARGET = process.env.AIGATE_API_URL ?? 'http://127.0.0.1:8501';

/** Ruta con la que MSW registra su service worker en el navegador. */
const MOCK_WORKER_PATH = '/mockServiceWorker.js';

/**
 * Service worker de MSW **solo en el servidor de desarrollo**.
 *
 * Se lee de `node_modules/msw` (misma versión que la dependencia) y se sirve con
 * un middleware: no hay `public/`, así que `vite build` nunca copia el worker a
 * `dist/` y el artefacto distribuido no puede activar el modo simulado.
 */
function mockServiceWorker(): Plugin {
  const require = createRequire(import.meta.url);
  return {
    name: 'aigate-mock-service-worker',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(MOCK_WORKER_PATH, (_request, response, next) => {
        readFile(require.resolve('msw/mockServiceWorker.js')).then(
          (bytes) => {
            response.setHeader('content-type', 'text/javascript; charset=utf-8');
            response.setHeader('cache-control', 'no-store');
            response.setHeader('service-worker-allowed', '/');
            response.end(bytes);
          },
          () => next(),
        );
      });
    },
  };
}

export default defineConfig(({ command, mode }) => {
  // `--mode mock` es el atajo de `npm run dev:mock`; la bandera explícita manda.
  const flag = process.env.VITE_AIGATE_MOCK ?? (mode === 'mock' ? '1' : undefined);
  // En `vite build` la bandera es un error de configuración: el build falla aquí.
  const mock = resolveMockMode({ flag, production: command === 'build' }) === 'enabled';

  return {
    plugins: mock ? [react(), mockServiceWorker()] : [react()],
    define:
      flag === undefined
        ? {}
        : {
            'import.meta.env.VITE_AIGATE_MOCK': JSON.stringify(flag),
            'import.meta.env.VITE_AIGATE_MOCK_SCENARIO': JSON.stringify(
              process.env.VITE_AIGATE_MOCK_SCENARIO ?? '',
            ),
          },
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': { target: API_TARGET, changeOrigin: false },
      },
    },
    preview: {
      host: '127.0.0.1',
      port: 4173,
      proxy: {
        '/api': { target: API_TARGET, changeOrigin: false },
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
      assetsDir: 'assets',
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./tests/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
      restoreMocks: true,
      // Los módulos CSS no se inyectan en las pruebas: ninguna aserción depende de
      // nombres de clase, solo de roles, texto y atributos accesibles.
      css: false,
    },
  };
});
