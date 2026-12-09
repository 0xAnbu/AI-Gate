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
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BUNDLE_FORMAT = 1;
export const API_VERSION = process.env.AIGATE_API_VERSION ?? 'v1';
export const MANIFEST_NAME = 'aigate-build.json';

const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const FRONTEND = resolve(DIST, '..');

/**
 * Ficheros y directorios de `frontend/` que alimentan el artefacto. Es el contrato con
 * `src/aigate/api/frontend.py` (`SOURCE_FILES`/`SOURCE_DIRS`): los dos calculan la misma
 * huella `sources_sha256`, y con ella el servidor detecta fuentes modificadas sin reconstruir.
 */
const SOURCE_FILES = [
  'index.html',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'scripts/build-manifest.mjs',
];
const SOURCE_DIRS = ['src', 'public'];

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

/** Rutas de fuente que producen el artefacto (posix-relative a `frontend/`). */
async function listSources(root) {
  const found = [];
  for (const name of SOURCE_FILES) {
    if ((await stat(join(root, name)).catch(() => null))?.isFile()) found.push(name);
  }
  for (const directory of SOURCE_DIRS) {
    const base = join(root, directory);
    if (!(await stat(base).catch(() => null))?.isDirectory()) continue;
    for (const path of await listFiles(base)) {
      found.push(relative(root, path).split(sep).join('/'));
    }
  }
  return found.sort();
}

/** Huella acumulada del árbol de fuentes: `<ruta>\0<sha256>\n`, en orden estable. */
async function sourcesSha256(root) {
  const digest = createHash('sha256');
  const sources = {};
  for (const name of await listSources(root)) {
    const hash = await sha256(join(root, name));
    digest.update(`${name}\0${hash}\n`);
    sources[name] = hash;
  }
  return { digest: digest.digest('hex'), sources, count: Object.keys(sources).length };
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

const sources = await sourcesSha256(FRONTEND);
if (sources.count === 0) {
  console.error('build-manifest — no encuentro las fuentes del frontend: ¿estás en frontend/?');
  process.exit(1);
}

const manifest = {
  bundle_format: BUNDLE_FORMAT,
  api_version: API_VERSION,
  built_at: builtAt.toISOString().replace(/\.\d{3}Z$/, 'Z'),
  sources_sha256: sources.digest,
  sources_count: sources.count,
  sources: sources.sources,
  files,
};
await writeFile(join(DIST, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(
  `build-manifest → dist/${MANIFEST_NAME} (${Object.keys(files).length} ficheros · ` +
    `${sources.count} fuentes · api ${API_VERSION})`,
);
