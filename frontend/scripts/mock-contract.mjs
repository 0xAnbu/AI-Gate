#!/usr/bin/env node
/**
 * check:mock — los fixtures del modo simulado están **fijados** al contrato.
 *
 * Tres comprobaciones, todas contra `src/aigate/api/openapi-v1.json` (la instantánea que la consola
 * consume de verdad; su vigencia la guarda `npm run check:api` → `aigate.api.contract`):
 *
 *   1. **Forma**: cada cuerpo de `src/mocks/fixtures/*.json` valida contra el esquema de respuesta
 *      que el contrato declara para su `endpoint`/`status`.
 *   2. **Cobertura**: toda ruta `/api/v1` que `src/mocks/handlers.ts` sirve existe en el contrato,
 *      y todo `endpoint` declarado en un fixture tiene handler. Una ruta renombrada rompe esto en
 *      vez de dejar el modo simulado sirviendo una ruta fantasma.
 *   3. **Deriva**: la huella de las superficies que los fixtures usan (`fixtures/.contract.json`)
 *      se regenera y se compara. Si el contrato cambió y los fixtures no se regeneraron, falla.
 *
 * Uso:
 *   node scripts/mock-contract.mjs           # comprobar (gate)
 *   node scripts/mock-contract.mjs --write   # regenerar la huella tras una revisión de fixtures
 *
 * Código de salida: 0 = alineado, 1 = deriva o fixture inválido.
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
/**
 * Instantánea del contrato. `AIGATE_MOCK_OPENAPI` permite apuntar a otra copia: el gate lo usa para
 * demostrar que una deriva real se detecta (con una copia alterada), sin tocar la versionada.
 */
const SNAPSHOT =
  process.env.AIGATE_MOCK_OPENAPI ?? resolve(ROOT, '..', 'src/aigate/api/openapi-v1.json');
const FIXTURE_DIR = resolve(ROOT, 'src/mocks/fixtures');
const HANDLERS = resolve(ROOT, 'src/mocks/handlers.ts');
const FINGERPRINT = join(FIXTURE_DIR, '.contract.json');
const WRITE = process.argv.includes('--write');

const document = JSON.parse(await readFile(SNAPSHOT, 'utf8'));
const schemas = document.components?.schemas ?? {};
const paths = document.paths ?? {};

/** Resuelve un `$ref` local; cualquier otra cosa se devuelve tal cual. */
function deref(node) {
  let current = node;
  const seen = new Set();
  while (current && typeof current === 'object' && typeof current.$ref === 'string') {
    if (seen.has(current.$ref)) return current;
    seen.add(current.$ref);
    const name = current.$ref.replace('#/components/schemas/', '');
    current = schemas[name];
  }
  return current;
}

const problems = [];

function fail(where, message) {
  problems.push(`${where}: ${message}`);
}

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function matchesType(value, type) {
  const actual = typeOf(value);
  if (type === 'integer') return actual === 'number' && Number.isInteger(value);
  if (type === 'number') return actual === 'number';
  if (type === 'boolean' || type === 'string' || type === 'object' || type === 'array') {
    return actual === type;
  }
  if (type === 'null') return value === null;
  return true;
}

/**
 * Validación del subconjunto de JSON Schema que el contrato usa: `type`, `required`, `properties`,
 * `items`, `enum`, `anyOf`/`oneOf`/`allOf` y `additionalProperties: false`.
 */
function validate(value, schema, where) {
  const node = deref(schema);
  if (node === undefined || node === null || typeof node !== 'object') return;

  if (Array.isArray(node.allOf)) {
    for (const part of node.allOf) validate(value, part, where);
    return;
  }
  for (const keyword of ['anyOf', 'oneOf']) {
    if (!Array.isArray(node[keyword])) continue;
    const results = node[keyword].map((part) => {
      const before = problems.length;
      validate(value, part, where);
      const ok = problems.length === before;
      problems.splice(before);
      return ok;
    });
    if (!results.some(Boolean)) {
      fail(where, `no cumple ninguna de las ${keyword} declaradas`);
    }
    return;
  }
  if (Array.isArray(node.enum) && !node.enum.includes(value)) {
    fail(where, `valor ${JSON.stringify(value)} fuera del enum ${JSON.stringify(node.enum)}`);
    return;
  }
  const type = node.type;
  if (type !== undefined && !matchesType(value, type)) {
    fail(where, `tipo ${typeOf(value)} donde el contrato declara ${type}`);
    return;
  }
  if (type === 'object' || node.properties !== undefined) {
    if (typeOf(value) !== 'object') return;
    for (const required of node.required ?? []) {
      if (!(required in value)) fail(where, `falta el campo obligatorio "${required}"`);
    }
    const properties = node.properties ?? {};
    for (const [key, child] of Object.entries(value)) {
      if (properties[key] !== undefined) {
        validate(child, properties[key], `${where}.${key}`);
      } else if (node.additionalProperties === false) {
        fail(where, `campo no declarado "${key}" (additionalProperties: false)`);
      }
    }
  }
  if (type === 'array' && node.items !== undefined) {
    if (!Array.isArray(value)) return;
    value.forEach((item, index) => validate(item, node.items, `${where}[${index}]`));
  }
}

/** Operación del contrato para `METHOD /path` (con `{param}`), o `undefined`. */
function operationOf(method, path) {
  const item = paths[path];
  if (item === undefined) return undefined;
  return item[method.toLowerCase()];
}

/** Convierte un patrón de MSW (`:param`) al del contrato (`{param}`). */
function contractPathOf(pattern) {
  return pattern.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

const files = (await readdir(FIXTURE_DIR)).filter(
  (name) => name.endsWith('.json') && !name.startsWith('.'),
);
files.sort();

const endpointSchemas = new Map();
const fixtureEndpoints = new Set();
let entries = 0;
let gaps = 0;

for (const file of files) {
  const where = `fixtures/${file}`;
  const data = JSON.parse(await readFile(join(FIXTURE_DIR, file), 'utf8'));
  for (const [key, entry] of Object.entries(data)) {
    entries += 1;
    const label = `${where}#${key}`;
    if (typeof entry?.endpoint !== 'string' || typeof entry?.status !== 'string') {
      fail(label, 'la entrada necesita "endpoint" ("METHOD /api/v1/..."), "status" y "body"');
      continue;
    }
    const space = entry.endpoint.indexOf(' ');
    const method = entry.endpoint.slice(0, space);
    const path = entry.endpoint.slice(space + 1);
    const operation = operationOf(method, path);
    if (operation === undefined) {
      fail(label, `el contrato no declara ${entry.endpoint}`);
      continue;
    }
    fixtureEndpoints.add(path);
    const response = operation.responses?.[entry.status];
    const schema = response?.content?.['application/json']?.schema;
    if (schema === undefined) {
      // Hueco declarado: el contrato no tipa esta respuesta (los errores con envoltorio
      // `{ error: { code, message } }` no se declaran en ninguna operación de la instantánea). Se
      // exige el motivo por escrito; el hueco se cuenta y se informa, nunca se silencia.
      if (typeof entry.contractGap === 'string' && entry.contractGap.trim() !== '') {
        gaps += 1;
        continue;
      }
      fail(
        label,
        `el contrato no declara la respuesta ${entry.status} de ${entry.endpoint}: añade "contractGap" con el motivo`,
      );
      continue;
    }
    validate(entry.body, schema, label);
    endpointSchemas.set(
      `${method} ${path} ${entry.status}`,
      createHash('sha256')
        .update(JSON.stringify(deref(schema)))
        .digest('hex')
        .slice(0, 16),
    );
  }
}

// Cobertura: rutas servidas por los handlers frente al contrato y frente a los fixtures.
const source = await readFile(HANDLERS, 'utf8');
const prefixMatch = /const PREFIX = '([^']+)'/.exec(source);
if (prefixMatch === null) fail('src/mocks/handlers.ts', 'no se encontró la constante PREFIX');
const PREFIX = prefixMatch?.[1] ?? '';
const served = new Set();
for (const match of source.matchAll(
  /http\.(get|post|put|delete|patch|all)\(\s*`\$\{PREFIX\}([^`]*)`/g,
)) {
  // El comodín final es la red de seguridad (501): no representa una ruta del contrato.
  if (match[2] === '/*') continue;
  served.add(PREFIX + contractPathOf(match[2]));
}
if (served.size === 0) fail('src/mocks/handlers.ts', 'no se reconoció ninguna ruta servida');
for (const path of served) {
  if (paths[path] === undefined)
    fail('src/mocks/handlers.ts', `sirve ${path}, que no está en el contrato`);
}
for (const path of fixtureEndpoints) {
  if (!served.has(path)) fail('src/mocks/handlers.ts', `ningún handler sirve ${path}`);
}

// Deriva: huella de las superficies que los fixtures usan.
const fingerprint = Object.fromEntries(
  [...endpointSchemas.entries()].sort(([a], [b]) => (a < b ? -1 : 1)),
);
const rendered = `${JSON.stringify(fingerprint, null, 2)}\n`;

if (WRITE) {
  await writeFile(FINGERPRINT, rendered, 'utf8');
  console.log(`check:mock → fixtures/.contract.json regenerado (${entries} entradas)`);
}

if (problems.length > 0) {
  console.error(`check:mock — ${problems.length} problema(s):`);
  for (const problem of problems) console.error(`  · ${problem}`);
  process.exit(1);
}

const committed = await readFile(FINGERPRINT, 'utf8').catch(() => '');
if (committed !== rendered) {
  console.error(
    'check:mock — DERIVA: el contrato cambió en las superficies que usan los fixtures.\n' +
      '  Revisa los fixtures afectados y ejecuta: npm run mock:fixtures',
  );
  process.exit(1);
}

console.log(
  `check:mock — ${entries} entradas · ${files.length} dominios · ${fixtureEndpoints.size} rutas fijadas al contrato · ${gaps} huecos declarados (contractGap)`,
);
console.log(
  `check:mock — huella fixtures/.contract.json al día (${Object.keys(fingerprint).length} respuestas)`,
);
