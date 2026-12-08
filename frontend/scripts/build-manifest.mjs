#!/usr/bin/env node
/**
 * build-manifest — escribe `dist/aigate-build.json`, el manifiesto del artefacto.
 *
 * Es la fuente de verdad de lo que se compiló: la API recalcula estos hashes antes de servir
 * nada (`src/aigate/api/frontend.py`, `verify_bundle`) y rechaza un bundle incoherente con
 * `503 frontend_incompatible`. Por eso el manifiesto declara **todos** los ficheros del bundle
 * salvo él mismo, y `bundle_format`/`api_version` deben coincidir con los del servidor
 * (`BUNDLE_FORMAT = 1`, `ApiSettings.api_version = "v1"`).
 *
 * `built_at` es el único campo no reproducible; se puede fijar con `SOURCE_DATE_EPOCH`.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BUNDLE_FORMAT = 1;
export const API_VERSION = process.env.AIGATE_API_VERSION ?? 'v1';
export const MANIFEST_NAME = 'aigate-build.json';

const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

/** Todos los ficheros del árbol, en orden estable (posix-relative). */
async function listFiles(root) {
  const found = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
      } else if (entry.isFile()) {
        found.push(path);
      }
    }
  }
  await walk(root);
  return found.sort();
}

async function sha256(path) {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}

const files = {};
for (const path of await listFiles(DIST)) {
  const name = relative(DIST, path).split(sep).join('/');
  if (name === MANIFEST_NAME) continue;
  files[name] = await sha256(path);
}

if (Object.keys(files).length === 0) {
  console.error('build-manifest — dist/ está vacío: ejecuta antes `vite build`.');
  process.exit(1);
}

const epoch = Number(process.env.SOURCE_DATE_EPOCH);
const builtAt = new Date(Number.isFinite(epoch) && epoch > 0 ? epoch * 1000 : Date.now());

const manifest = {
  bundle_format: BUNDLE_FORMAT,
  api_version: API_VERSION,
  built_at: builtAt.toISOString().replace(/\.\d{3}Z$/, 'Z'),
  files,
};
await writeFile(join(DIST, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(
  `build-manifest → dist/${MANIFEST_NAME} (${Object.keys(files).length} ficheros · api ${API_VERSION})`,
);
