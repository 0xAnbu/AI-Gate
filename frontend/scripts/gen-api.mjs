#!/usr/bin/env node
/**
 * gen:api — deriva `src/api/generated/schema.d.ts` de la instantánea OpenAPI versionada.
 *
 * Camino reproducible, sin servidor y sin red:
 *
 *   1. la instantánea la genera y la vigila el backend (`python -m aigate.api.contract`);
 *   2. este script la convierte en tipos TypeScript.
 *
 * El resultado es determinista: la misma instantánea produce byte a byte el mismo fichero,
 * así que `npm run check:api` detecta cualquier desfase sin arrancar nada.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import openapiTS, { astToString } from 'openapi-typescript';

import { SNAPSHOT } from './openapi-source.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const OUTPUT = resolve(HERE, '..', 'src/api/generated/schema.d.ts');

export const HEADER = `/**
 * GENERADO AUTOMÁTICAMENTE — no editar a mano.
 *
 * Origen: src/aigate/api/openapi-v1.json (instantánea del contrato /api/v1).
 * Regenerar: npm run gen:api   Comprobar deriva: npm run check:api
 */

`;

/** Tipos TypeScript de un documento OpenAPI ya cargado. */
export async function renderSchemaFrom(document) {
  return HEADER + astToString(await openapiTS(document));
}

/** Tipos TypeScript de la instantánea versionada. */
export async function renderSchema() {
  return renderSchemaFrom(JSON.parse(await readFile(SNAPSHOT, 'utf8')));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = await renderSchema();
  await mkdir(dirname(OUTPUT), { recursive: true });
  await writeFile(OUTPUT, output, 'utf8');
  console.log(`gen:api → src/api/generated/schema.d.ts (${output.length} bytes)`);
}
