// @vitest-environment node
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const dist = resolve(__dirname, '..', 'dist');

async function listFiles(directory: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await listFiles(absolute)));
    else if (entry.isFile()) found.push(relative(dist, absolute));
  }
  return found.sort();
}

async function digest(file: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(join(dist, file)))
    .digest('hex');
}

interface BuildManifest {
  bundle_format: number;
  api_version: string;
  name: string;
  built_at: string;
  files: Record<string, string>;
}

/**
 * El artefacto compilado se versiona y lo monta el servidor Python: el
 * manifiesto es su índice. Esta prueba recalcula los hashes, así que un
 * manifiesto editado a mano (o un `dist/` sin reconstruir) falla aquí.
 *
 * Se omite si no hay `dist/` (clon sin build previo); CI siempre construye antes.
 */
describe.skipIf(!existsSync(dist))('dist/aigate-build.json', () => {
  it('existe y respeta el contrato exacto del manifiesto', async () => {
    const manifest = JSON.parse(
      await readFile(join(dist, 'aigate-build.json'), 'utf8'),
    ) as BuildManifest;

    expect(Object.keys(manifest).sort()).toEqual([
      'api_version',
      'built_at',
      'bundle_format',
      'files',
      'name',
    ]);
    expect(manifest.bundle_format).toBe(1);
    expect(manifest.api_version).toBe('v1');
    expect(manifest.name).toBe('aigate-console');
    expect(manifest.built_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(Number.isNaN(Date.parse(manifest.built_at))).toBe(false);
  });

  it('enumera todos los ficheros de dist/ con su sha256 real', async () => {
    const manifest = JSON.parse(
      await readFile(join(dist, 'aigate-build.json'), 'utf8'),
    ) as BuildManifest;
    const files = (await listFiles(dist)).filter((file) => file !== 'aigate-build.json');

    expect(Object.keys(manifest.files).sort()).toEqual(files);
    for (const file of files) {
      expect(manifest.files[file]).toBe(await digest(file));
    }
  });

  it('incluye index.html y activos con hash en el nombre', async () => {
    const manifest = JSON.parse(
      await readFile(join(dist, 'aigate-build.json'), 'utf8'),
    ) as BuildManifest;
    expect(manifest.files['index.html']).toMatch(/^[0-9a-f]{64}$/);

    const assets = Object.keys(manifest.files).filter((file) => file.startsWith('assets/'));
    expect(assets.length).toBeGreaterThan(0);
    for (const asset of assets) {
      expect(asset).toMatch(/-[A-Za-z0-9_-]{8,}\.(js|css|webp)$/);
    }
  });
});
