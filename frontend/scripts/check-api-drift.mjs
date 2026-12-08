#!/usr/bin/env node
/**
 * check:api — detección de deriva del contrato, sin backend arrancado.
 *
 * Obtiene el OpenAPI real desde la fábrica de la aplicación Python (ver
 * `openapi-source.mjs`) y comprueba:
 *
 *   1. `openapi/openapi.json` coincide con ese contrato   → si no: npm run snapshot:api
 *   2. `src/api/generated/schema.d.ts` corresponde a ese
 *      contrato y, además, al snapshot comprometido        → si no: npm run gen:api
 *
 * Código de salida: 0 = sin deriva, 1 = deriva o imposibilidad de comprobar.
 */
import { readFile } from 'node:fs/promises';
import { renderSchema, renderSchemaFrom, SNAPSHOT, OUTPUT } from './gen-api.mjs';
import { loadBackendSchema, normalise } from './openapi-source.mjs';

function firstDifference(expected, actual) {
  const left = JSON.stringify(expected, null, 2).split('\n');
  const right = JSON.stringify(actual, null, 2).split('\n');
  const limit = Math.max(left.length, right.length);
  for (let index = 0; index < limit; index += 1) {
    if (left[index] !== right[index]) {
      return `línea ${index + 1}\n      commiteado: ${left[index] ?? '(fin)'}\n      backend   : ${right[index] ?? '(fin)'}`;
    }
  }
  return 'sin diferencias';
}

let live;
try {
  live = await loadBackendSchema();
} catch (error) {
  console.error(`check:api — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

const problems = [];
const liveSchema = normalise(live.schema);
const snapshot = normalise(JSON.parse(await readFile(SNAPSHOT, 'utf8')));
const committedTypes = await readFile(OUTPUT, 'utf8');

// (1) Snapshot frente al contrato real.
if (JSON.stringify(liveSchema) !== JSON.stringify(snapshot)) {
  problems.push(
    `openapi/openapi.json no coincide con ${live.source}.\n      primera diferencia: ${firstDifference(snapshot, liveSchema)}\n      ejecuta: npm run snapshot:api && npm run gen:api`,
  );
}

// (2) Tipos frente al contrato real.
if ((await renderSchemaFrom(live.schema)) !== committedTypes) {
  problems.push(
    `src/api/generated/schema.d.ts no corresponde a ${live.source}.\n      ejecuta: npm run gen:api`,
  );
}

// (3) Coherencia interna: el snapshot comprometido produce los tipos comprometidos.
if ((await renderSchema()) !== committedTypes) {
  problems.push(
    'src/api/generated/schema.d.ts no corresponde a openapi/openapi.json.\n      ejecuta: npm run gen:api',
  );
}

if (problems.length > 0) {
  console.error(`check:api — DERIVA del contrato (${problems.length} problema(s)):`);
  for (const problem of problems) console.error(`  · ${problem}`);
  process.exit(1);
}

const pathCount = Object.keys(snapshot.paths ?? {}).length;
const schemaCount = Object.keys(snapshot.components?.schemas ?? {}).length;
console.log(`check:api — contrato sin deriva (fuente: ${live.source})`);
console.log(
  `check:api — ${pathCount} rutas · ${schemaCount} esquemas · openapi ${snapshot.openapi} · api ${snapshot.info?.version ?? '?'}`,
);
