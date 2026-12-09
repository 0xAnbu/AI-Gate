import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Texturas del «Abrigo burdeos» (V01/V03).
 *
 * La consola no pinta su identidad sin el tejido: fondo, tarjetas, cabecera y barra lateral se
 * construyen sobre estas tres imágenes. Los derechos no están confirmados (D-059), así que los
 * bytes son exactamente los del prototipo entregado y no se regeneran: esta prueba fija los
 * SHA-256 que documenta `docs/DESIGN_SYSTEM.md` §2 y falla si alguien los sustituye, los
 * recomprime o los pierde — el modo de fallo que dejó la consola sin texturas tras T17.
 */
const ASSETS = resolve(dirname(fileURLToPath(import.meta.url)), '../src/assets');

const TEXTURES = {
  'cloth.webp': '9fc5d6e25cdb85721c222d25a8fad1e13b3553bf4688f01dd8ff5f044f2fe565',
  'rose.webp': 'd9fec2858bd3be5d10161f1c771986b9fa0195ab06e9648051deb8660c8d7991',
  'metric-cloth.webp': '0915bd74f5742397213219122f5bd852a9e86ac2d99ea575464f3560ac5d34e8',
} as const;

describe('texturas locales del abrigo', () => {
  for (const [name, digest] of Object.entries(TEXTURES)) {
    it(`${name} existe con los bytes del prototipo`, () => {
      const bytes = readFileSync(resolve(ASSETS, name));
      expect(bytes.byteLength).toBeGreaterThan(100_000);
      // Firma RIFF/WEBP: el recurso es una imagen WebP real, no un marcador de posición.
      expect(bytes.subarray(0, 4).toString('latin1')).toBe('RIFF');
      expect(bytes.subarray(8, 12).toString('latin1')).toBe('WEBP');
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(digest);
    });
  }

  it('el plugin del build las toma del directorio versionado', () => {
    const config = readFileSync(resolve(ASSETS, '../../vite.config.ts'), 'utf8');
    expect(config).toContain("resolve(ROOT, 'src/assets')");
    // Los nombres que emite el build son los que consume la hoja de estilos.
    for (const name of Object.keys(TEXTURES)) {
      expect(config).toContain(`'${name}'`);
    }
  });
});
