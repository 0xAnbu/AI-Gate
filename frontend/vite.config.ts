import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const ROOT = dirname(fileURLToPath(import.meta.url));

/**
 * La consola pide `/api/v1` a su propio origen: el proxy del servidor de desarrollo evita CORS
 * y hace que la cookie de sesión y el `Origin` que exige la API coincidan. En producción el
 * artefacto compilado lo sirve la propia API desde el mismo origen (T14), así que el código no
 * lleva ninguna URL absoluta.
 *
 * `changeOrigin: false` es deliberado: la API solo atiende nombres locales (`Host`), así que se
 * reenvía el host original en lugar de reescribirlo.
 */
const API_TARGET = process.env.AIGATE_API_URL ?? 'http://127.0.0.1:8501';

/**
 * Texturas del abrigo (D-059: derechos sin confirmar, uso local, **no redistribuir**).
 *
 * No se copian al árbol del frontend: se leen en tiempo de compilación del directorio estático
 * del backend Python, que ya es su origen versionado (`src/aigate/dashboard/static/`, con sus
 * hashes en `assets.json`). Así existe una sola copia en el repositorio y ninguna declaración de
 * derechos nueva.
 *
 * - En desarrollo se sirven con un middleware propio.
 * - En `vite build` se emiten como `dist/assets/textures/*.webp`, que es la única ruta de
 *   recursos que la API sirve del bundle (`src/aigate/api/frontend.py` → `/assets/{path}`).
 * - Si el directorio no existe (por ejemplo, un build sin el árbol Python), el plugin no emite
 *   nada y la hoja de estilos cae a su degradado: el fondo, las superficies y la paleta siguen
 *   definidos por tokens, así que la consola se lee igual, solo sin el tejido.
 */
const TEXTURE_DIR =
  process.env.AIGATE_TEXTURE_DIR ?? resolve(ROOT, '../src/aigate/dashboard/static');
const TEXTURES = ['cloth.webp', 'rose.webp', 'metric-cloth.webp'] as const;
const TEXTURE_ROUTE = '/assets/textures/';

function textileTextures(): Plugin {
  const available = (): string[] => TEXTURES.filter((name) => existsSync(join(TEXTURE_DIR, name)));

  return {
    name: 'aigate-textures',
    configureServer(server) {
      // Registrado en el cuerpo (no devuelto) para entrar antes de los middlewares internos.
      server.middlewares.use(TEXTURE_ROUTE, (request, response, next) => {
        const name = (request.url ?? '').replace(/^\//, '').split('?')[0] ?? '';
        if (!TEXTURES.includes(name as (typeof TEXTURES)[number])) {
          next();
          return;
        }
        readFile(join(TEXTURE_DIR, name)).then(
          (bytes) => {
            response.setHeader('content-type', 'image/webp');
            response.setHeader('cache-control', 'no-store');
            response.end(bytes);
          },
          () => next(),
        );
      });
    },
    async generateBundle() {
      for (const name of available()) {
        this.emitFile({
          type: 'asset',
          fileName: `assets/textures/${name}`,
          source: await readFile(join(TEXTURE_DIR, name)),
        });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), textileTextures()],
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
    // Los módulos CSS no se inyectan en las pruebas: ninguna aserción depende de nombres de
    // clase, solo de roles, texto y atributos accesibles.
    css: false,
  },
});
