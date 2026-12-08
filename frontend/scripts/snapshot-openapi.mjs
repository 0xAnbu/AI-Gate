#!/usr/bin/env node
/**
 * snapshot:api — exporta el contrato OpenAPI real del backend a
 * `openapi/openapi.json`.
 *
 * Funciona sin servidor arrancado: usa la fábrica de la aplicación Python (ver
 * `openapi-source.mjs`). Las claves se escriben ordenadas para que el diff de
 * git sea legible y el resultado sea determinista.
 *
 * Flujo completo: npm run snapshot:api && npm run gen:api
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBackendSchema, normalise } from './openapi-source.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, 'openapi/openapi.json');

const { schema, source } = await loadBackendSchema();
const normalised = normalise(schema);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify(normalised, null, 2)}\n`, 'utf8');

const paths = Object.keys(normalised.paths ?? {}).length;
console.log(`snapshot:api — openapi/openapi.json: ${paths} rutas, openapi ${normalised.openapi}`);
console.log(`snapshot:api — fuente: ${source}`);
