#!/usr/bin/env node
/**
 * build-manifest — escribe `dist/aigate-build.json` tras `vite build`.
 *
 * El servidor Python monta el SPA y necesita saber qué ficheros lo componen. El
 * manifiesto los enumera con su sha256 para que el backend pueda servirlos sin
 * adivinar nombres hasheados y para que un `dist/` manipulado a mano se detecte
 * (`npm run check:bundle`).
 *
 * Forma exacta del contrato (no añadir ni quitar campos sin cambiar la versión):
 * {
 *   "bundle_format": 1,
 *   "api_version": "v1",
 *   "name": "aigate-console",
 *   "built_at": "<ISO 8601 UTC>",
 *   "files": { "<ruta relativa a dist/>": "<sha256 hex minúsculas>" }
 * }
 *
 * `files` cubre TODOS los ficheros de `dist/` excepto el propio manifiesto.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MANIFEST_NAME = 'aigate-build.json';
export const BUNDLE_FORMAT = 1;
export const API_VERSION = 'v1';
export const BUNDLE_NAME = 'aigate-console';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DIST = resolve(root, 'dist');

/** Todos los ficheros de un directorio, en orden estable, con rutas POSIX relativas. */
export async function listFiles(directory) {
  const found = [];
  const walk = async (current) => {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const absolute = join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute);
      } else if (entry.isFile()) {
        found.push(relative(directory, absolute).split(sep).join('/'));
      }
    }
  };
  await walk(directory);
  return found.sort();
}

export async function sha256(file) {
  const buffer = await readFile(file);
  return createHash('sha256').update(buffer).digest('hex');
}

/** Contenido esperado del manifiesto para un `dist/` concreto. */
export async function computeManifest(dist = DIST, builtAt) {
  const files = {};
  for (const file of await listFiles(dist)) {
    if (file === MANIFEST_NAME) continue;
    files[file] = await sha256(join(dist, file));
  }
  return {
    bundle_format: BUNDLE_FORMAT,
    api_version: API_VERSION,
    name: BUNDLE_NAME,
    built_at: builtAt ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    files,
  };
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const exists = await stat(DIST).then(
    (info) => info.isDirectory(),
    () => false,
  );
  if (!exists) {
    console.error('build-manifest — no existe dist/. Ejecuta antes: npm run build');
    process.exit(1);
  }
  const manifest = await computeManifest();
  await writeFile(resolve(DIST, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(
    `build-manifest — dist/${MANIFEST_NAME}: ${Object.keys(manifest.files).length} ficheros, api_version ${API_VERSION}`,
  );
}
