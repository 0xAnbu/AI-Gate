#!/usr/bin/env node
/**
 * gen:api — genera `src/api/generated/schema.d.ts` a partir del snapshot
 * `openapi/openapi.json`.
 *
 * Camino reproducible (sin servidor, sin red):
 *   1. `npm run snapshot:api`  exporta el contrato del backend en marcha.
 *   2. `npm run gen:api`       deriva los tipos TypeScript del snapshot.
 *
 * El resultado es determinista: el mismo contrato produce byte a byte el mismo
 * fichero, así que `npm run check:api` y `tests/openapi.test.ts` detectan
 * cualquier desfase sin arrancar el servidor.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import openapiTS, { astToString } from 'openapi-typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SNAPSHOT = resolve(root, 'openapi/openapi.json');
export const OUTPUT = resolve(root, 'src/api/generated/schema.d.ts');

export const HEADER = `/**
 * GENERADO AUTOMÁTICAMENTE — no editar a mano.
 *
 * Origen: openapi/openapi.json (snapshot del contrato /api/v1 del backend).
 * Regenerar: npm run gen:api        Actualizar el snapshot: npm run snapshot:api
 * Comprobar desfase: npm run check:api y tests/openapi.test.ts
 */

`;

/** Tipos TypeScript para un documento OpenAPI ya cargado. */
export async function renderSchemaFrom(schema) {
  const ast = await openapiTS(schema);
  return HEADER + astToString(ast);
}

/** Tipos TypeScript del snapshot comprometido. */
export async function renderSchema() {
  const raw = await readFile(SNAPSHOT, 'utf8');
  return renderSchemaFrom(JSON.parse(raw));
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const output = await renderSchema();
  await mkdir(dirname(OUTPUT), { recursive: true });
  await writeFile(OUTPUT, output, 'utf8');
  console.log(`gen:api → ${OUTPUT.split('/').slice(-3).join('/')} (${output.length} bytes)`);
}
