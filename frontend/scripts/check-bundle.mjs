#!/usr/bin/env node
/**
 * check:bundle — verifica que `dist/` y su manifiesto se corresponden.
 *
 * Falla (exit 1) si:
 *   - falta `dist/aigate-build.json` o `dist/index.html`;
 *   - el manifiesto declara un fichero que no existe, o al contrario;
 *   - algún sha256 no coincide con el contenido real (manifest editado a mano);
 *   - `bundle_format`, `api_version`, `name` o `built_at` no respetan el contrato.
 *
 * Apto para CI inmediatamente después de `npm run build`.
 */
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  API_VERSION,
  BUNDLE_FORMAT,
  BUNDLE_NAME,
  DIST,
  MANIFEST_NAME,
  computeManifest,
} from './build-manifest.mjs';

const problems = [];
const manifestPath = join(DIST, MANIFEST_NAME);

const distExists = await stat(DIST).then(
  (info) => info.isDirectory(),
  () => false,
);
if (!distExists) {
  console.error('check:bundle — no existe dist/. Ejecuta: npm run build');
  process.exit(1);
}

let manifest;
try {
  manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
} catch (error) {
  console.error(
    `check:bundle — no se puede leer dist/${MANIFEST_NAME}: ${error instanceof Error ? error.message : String(error)}. Ejecuta: npm run build`,
  );
  process.exit(1);
}

// Campos exactos del contrato.
const keys = Object.keys(manifest).sort().join(',');
if (keys !== 'api_version,built_at,bundle_format,files,name') {
  problems.push(`campos inesperados o ausentes: ${keys || '(ninguno)'}`);
}
if (manifest.bundle_format !== BUNDLE_FORMAT) {
  problems.push(`bundle_format ${JSON.stringify(manifest.bundle_format)} ≠ ${BUNDLE_FORMAT}`);
}
if (manifest.api_version !== API_VERSION) {
  problems.push(`api_version ${JSON.stringify(manifest.api_version)} ≠ "${API_VERSION}"`);
}
if (manifest.name !== BUNDLE_NAME) {
  problems.push(`name ${JSON.stringify(manifest.name)} ≠ "${BUNDLE_NAME}"`);
}
if (
  typeof manifest.built_at !== 'string' ||
  !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(manifest.built_at) ||
  Number.isNaN(Date.parse(manifest.built_at))
) {
  problems.push(`built_at no es ISO 8601 UTC en segundos: ${JSON.stringify(manifest.built_at)}`);
}

// Contenido real frente a lo declarado.
const expected = await computeManifest(DIST, manifest.built_at);
const declared = manifest.files && typeof manifest.files === 'object' ? manifest.files : {};

for (const [file, hash] of Object.entries(expected.files)) {
  if (!(file in declared)) {
    problems.push(`fichero no declarado en el manifiesto: ${file}`);
  } else if (declared[file] !== hash) {
    problems.push(
      `sha256 distinto: ${file} (manifiesto ${String(declared[file]).slice(0, 12)}…, real ${hash.slice(0, 12)}…)`,
    );
  }
}
for (const file of Object.keys(declared)) {
  if (!(file in expected.files)) {
    problems.push(`el manifiesto declara un fichero que no existe: ${file}`);
  }
}
if (typeof declared['index.html'] !== 'string') {
  problems.push('el manifiesto no incluye index.html');
}

if (problems.length > 0) {
  console.error(`check:bundle — ${problems.length} problema(s) en dist/${MANIFEST_NAME}:`);
  for (const problem of problems) console.error(`  · ${problem}`);
  console.error('Regenera el artefacto: npm run build');
  process.exit(1);
}

console.log(
  `check:bundle — dist/ coherente: ${Object.keys(expected.files).length} ficheros verificados (bundle_format ${BUNDLE_FORMAT}, api_version ${API_VERSION})`,
);
console.log(`check:bundle — dist/ raíz: ${resolve(DIST)}`);
