#!/usr/bin/env node
/**
 * check:api — detección de deriva del contrato, en dos comprobaciones separadas.
 *
 *   1. **La instantánea describe la aplicación.** La resuelve el comprobador del backend
 *      (`python -m aigate.api.contract`): reconstruye `create_app().openapi()` y la compara
 *      con `src/aigate/api/openapi-v1.json`. Si falla, se regenera la instantánea en el
 *      mismo commit del cambio de contrato.
 *   2. **Los tipos corresponden a la instantánea.** Se vuelven a derivar aquí y se comparan
 *      con `src/api/generated/schema.d.ts`. Si falla, `npm run gen:api`.
 *
 * Código de salida: 0 = sin deriva, 1 = deriva o imposibilidad de comprobar.
 */
import { readFile } from 'node:fs/promises';

import { OUTPUT, renderSchema } from './gen-api.mjs';
import { checkSnapshotWithBackend, SNAPSHOT } from './openapi-source.mjs';

const problems = [];

let backend;
try {
  backend = await checkSnapshotWithBackend();
} catch (error) {
  console.error(`check:api — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

if (!backend.ok) {
  problems.push(
    `la instantánea no describe la aplicación (${backend.interpreter} -m aigate.api.contract):\n${backend.output.replace(/^/gm, '      ')}\n      ejecuta: python -m aigate.api.contract --update && npm run gen:api`,
  );
}

const generated = await renderSchema();
const committed = await readFile(OUTPUT, 'utf8').catch(() => '');
if (generated !== committed) {
  const expected = generated.split('\n');
  const actual = committed.split('\n');
  const index = expected.findIndex((line, position) => line !== actual[position]);
  problems.push(
    `src/api/generated/schema.d.ts no corresponde a la instantánea.\n      primera diferencia en la línea ${index + 1}:\n      generado  : ${expected[index] ?? '(fin)'}\n      commiteado: ${actual[index] ?? '(fin)'}\n      ejecuta: npm run gen:api`,
  );
}

if (problems.length > 0) {
  console.error(`check:api — DERIVA del contrato (${problems.length} problema(s)):`);
  for (const problem of problems) console.error(`  · ${problem}`);
  process.exit(1);
}

const document = JSON.parse(await readFile(SNAPSHOT, 'utf8'));
const paths = Object.keys(document.paths ?? {}).length;
const schemas = Object.keys(document.components?.schemas ?? {}).length;
console.log(`check:api — contrato sin deriva (${backend.interpreter} -m aigate.api.contract)`);
console.log(
  `check:api — ${paths} rutas · ${schemas} esquemas · openapi ${document.openapi} · api ${document.info?.version ?? '?'}`,
);
