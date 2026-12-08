import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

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

export default defineConfig({
  plugins: [react()],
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
});
