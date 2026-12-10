#!/usr/bin/env node
/**
 * Evidencia en navegador real de filtros, facetas, paginación, detalle y replay (`browser` de T07).
 *
 *   node e2e/trafico-detalle.mjs [--evidence-dir DIR] [--only id,id] [--negative <control>]
 *
 * Qué hace, con código de salida real:
 *  1. arranca el stack **real** (`python -m aigate.api` sirviendo `frontend/dist`) sobre una copia
 *     del almacén demo —sin dobles de la API— y sube por el endpoint real de carga un origen de
 *     **30 eventos** sintéticos, porque la paginación de 25 en 25 necesita más de una página;
 *  2. recorre los escenarios de T07 y compara, en Chromium, lo que la vista **pinta** con lo que el
 *     motor **devuelve** para la misma selección: filas tras cada filtro, opciones de faceta
 *     servidas, recuentos del pie, páginas, las seis secciones del detalle con sus valores, y los
 *     cuatro controles del replay con su reloj;
 *  3. falla si falta una columna, rótulo o sección, si un recuento no es el del motor, si la vista
 *     ofrece un valor que el motor no publicó, o si un escenario emite una mutación no declarada;
 *  4. guarda una captura por escenario en `<evidencia>/<escenario>.png` y escribe
 *     `trafico-report.json` / `trafico-report.md`;
 *  5. con `--negative` ejecuta un control negativo que **tiene** que salir con 1: un pie con el
 *     recuento sin filtrar (`footer-count`) o una faceta inventada por el cliente
 *     (`client-facet`).
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { chromium } from 'playwright';

import {
  BROWSER_ARGS,
  ROOT,
  buildIfNeeded,
  freePort,
  log,
  prepareState,
  servedProvenance,
  startApi,
  stopApi,
  waitReady,
} from './stack.mjs';

const DEFAULT_EVIDENCE = '/home/kali/Development/.aigate-evidence/T07/browser';
const STATE_DIR = '/tmp/aigate-t07-trafico';
const VIEWPORT = { width: 1440, height: 900 };
/**
 * Techo de peticiones por escenario.
 *
 * Un bucle de lecturas (por ejemplo, un reloj de replay que pidiera un fotograma por fotograma del
 * navegador) no es «tráfico normal»: es un defecto, y tiene que hacer fallar el arnés. El escenario
 * más hablador no pasa de unas decenas de peticiones.
 */
const REQUESTS_PER_SCENARIO = 120;
const EMPTY_SOURCE = 'upload:0123456789abcdef.json';
const BROKEN_SOURCE = 'upload:abcdefabcdef0123.json';
const DEFAULT_SOURCE = 'fixture:events-lab-e7.json';
/** `POST /traffic/monitor` es una lectura por contrato: no cuenta como mutación. */
const READ_POSTS = new Set(['/api/v1/traffic/monitor', '/api/v1/sources/upload']);
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** Cabeceras de la tabla, en el orden del baseline (`traffic.COLUMNS`). */
const COLUMNS = [
  'Momento (UTC)',
  'Origen',
  'Destino',
  'Proto',
  'Decisión',
  'Regla',
  'Agente / ámbito',
  'Nombre observado',
  'Categoría',
  'Prob. IA (ML)',
  'Dirección',
  'Revisión',
];
/** Dimensiones de filtro, en el orden del baseline (`services.FILTER_KEYS`). */
const FILTERS = [
  ['scope', 'Agente / ámbito'],
  ['category', 'Categoría'],
  ['action', 'Decisión'],
  ['rule', 'Regla'],
  ['protocol', 'Protocolo'],
  ['direction', 'Dirección'],
];
/** Las seis secciones obligatorias del detalle (`traffic._detail`), en su orden. */
const DETAIL_SECTIONS = [
  'Evidencia determinista',
  'Evidencia ML',
  'Clasificación de la evidencia',
  'Decisión',
  'Traducibilidad y aplicación',
];

const args = process.argv.slice(2);
function option(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
}
const evidence = option('evidence-dir', DEFAULT_EVIDENCE);
/** Se genera en el directorio de evidencias de ESTA ejecución: nunca una ruta absoluta fija. */
const FIXTURE = path.join(evidence, 'treinta-eventos.json');
const only = option('only', null);
const negative = option('negative', null);

const problems = [];
const results = [];
/** Datos que el arnés publica para la comparación con el baseline (`baseline_compare.py`). */
const facts = {};

function check(list, ok, message, detail) {
  list.push({ check: message, ok, detail: detail ?? null });
  if (!ok)
    problems.push(detail === undefined || detail === null ? message : `${message}: ${detail}`);
}

const squash = (value) => String(value).replace(/\s+/g, '');

async function settle(page) {
  await page.evaluate(() => document.fonts.ready.then(() => document.fonts.status));
  await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 45000 });
  await page.waitForTimeout(120);
}

async function open(page, base, route = '/') {
  await page.goto(`${base}${route}`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('nav[aria-label="Operaciones"]', { timeout: 60000 });
  await page.waitForFunction(() => document.body.innerText.length > 600, null, { timeout: 45000 });
  await settle(page);
}

/** Filas de la tabla que hay dentro de un contenedor con `data-testid`. */
async function tableRows(page, testId) {
  return page.evaluate((testId) => {
    const read = (table) => ({
      columns: Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent.trim()),
      rows: Array.from(table.querySelectorAll('tbody tr')).map((tr) =>
        Array.from(tr.querySelectorAll('td')).map((cell) =>
          (cell.textContent ?? '').replace(/\s+/g, ' ').trim(),
        ),
      ),
    });
    const wrapper = document.querySelector(`[data-testid="${testId}"]`);
    if (wrapper === null) return null;
    const table = wrapper.tagName === 'TABLE' ? wrapper : wrapper.querySelector('table');
    return table === null ? null : read(table);
  }, testId);
}

/** Filas de una tabla identificada por su nombre accesible (`aria-label`). */
async function rowsByLabel(page, label) {
  return page.evaluate((label) => {
    const table = Array.from(document.querySelectorAll('table')).find(
      (candidate) => candidate.getAttribute('aria-label') === label,
    );
    if (table === undefined) return null;
    return {
      columns: Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent.trim()),
      rows: Array.from(table.querySelectorAll('tbody tr')).map((tr) =>
        Array.from(tr.querySelectorAll('td')).map((cell) =>
          (cell.textContent ?? '').replace(/\s+/g, ' ').trim(),
        ),
      ),
    };
  }, label);
}

/**
 * Elige un valor en un selector simple de la consola.
 *
 * El control es un combobox de solo selección: abre su lista al pulsarlo y cada opción publica
 * `data-value` y un `data-testid` derivado del campo (`<testId>-option-<valor>`), así que se elige
 * por el valor que viaja a la API y no por el texto visible.
 */
async function pickOption(page, testId, value) {
  await page.getByTestId(testId).click();
  await page.getByTestId(`${testId}-option-${value}`).click();
}

/**
 * Abre la lista de una faceta y devuelve sus opciones, en el orden en que se pintan.
 *
 * Se cierra con Escape (el control lo declara) y no con un segundo clic: con etiquetas ya elegidas
 * ese clic puede caer sobre el botón de quitar de una de ellas en vez de sobre la caja.
 */
async function openFacet(page, testId) {
  await page.click(`[data-testid="filter-${testId}"]`);
  await page.waitForSelector('ul[role="listbox"]', { timeout: 15000 });
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('ul[role="listbox"] [role="option"]')).map((option) =>
      (option.textContent ?? '').trim(),
    ),
  );
}

async function closeFacet(page) {
  await page.keyboard.press('Escape');
  await page.waitForSelector('ul[role="listbox"]', { state: 'detached', timeout: 15000 });
}

/** Abre una faceta, elige un valor y cierra la lista. */
async function pick(page, testId, value) {
  await openFacet(page, testId);
  await page.evaluate((value) => {
    const option = Array.from(document.querySelectorAll('[role="option"]')).find(
      (candidate) => (candidate.textContent ?? '').trim() === value,
    );
    if (option !== undefined) option.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }, value);
  await closeFacet(page);
}

/** Filas del panel del replay, tal como se pintan (los ocho últimos flujos revelados). */
async function replayRows(page) {
  return page.evaluate(() => {
    const table = document.querySelector('[data-panel="panel-events-replay"] table');
    if (table === null) return [];
    return Array.from(table.querySelectorAll('tbody tr')).map((row) =>
      Array.from(row.querySelectorAll('td')).map((cell) =>
        (cell.textContent ?? '').replace(/\s+/g, ' ').trim(),
      ),
    );
  });
}

/** Lista `término → valor` de un `dl` de la consola. */
async function keyValue(page, testId) {
  return page.evaluate((testId) => {
    const list = document.querySelector(`[data-testid="${testId}"]`);
    if (list === null) return null;
    return Array.from(list.querySelectorAll('dt')).map((term) => ({
      label: term.textContent.replace(/\s+/g, ' ').trim(),
      value: (term.parentElement?.querySelector('dd')?.textContent ?? '')
        .replace(/\s+/g, ' ')
        .trim(),
    }));
  }, testId);
}

/** Las dos cifras del pie: «N de M eventos (filtrados / total)» y «Página P de Q». */
const footText = (page) =>
  page.evaluate(() => {
    const node = document.querySelector('[data-role="table-foot"]');
    if (node === null) return null;
    const spans = Array.from(node.children).map((child) => (child.textContent ?? '').trim());
    const count = (spans[0] ?? '').match(/^(\d+) de (\d+) eventos \(filtrados \/ total\)$/);
    const page_ = (spans[1] ?? '').match(/^Página (\d+) de (\d+)$/);
    if (count === null || page_ === null) return { spans };
    return [Number(count[1]), Number(count[2]), Number(page_[1]), Number(page_[2])];
  });

// --- cliente de la API (la autoridad con la que se compara la vista) --------------------------

function apiClient(base) {
  let cookie = '';
  let header = '';
  let token = '';
  const url = (p) => `${base}/api/v1${p}`;

  async function session() {
    const response = await fetch(url('/session'), { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`/session respondió ${response.status}`);
    cookie = (response.headers.get('set-cookie') ?? '').split(';')[0];
    const body = await response.json();
    header = body.csrf_header;
    token = body.csrf_token;
  }

  async function get(p) {
    const response = await fetch(url(p), {
      headers: { accept: 'application/json', cookie },
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`GET ${p} respondió ${response.status}`);
    return response.json();
  }

  async function send(p, init) {
    if (token === '') await session();
    const response = await fetch(url(p), {
      ...init,
      headers: {
        accept: 'application/json',
        cookie,
        [header]: token,
        origin: base,
        ...init.headers,
      },
      signal: AbortSignal.timeout(30000),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(`POST ${p} respondió ${response.status} (${payload?.error?.code})`);
    }
    return payload;
  }

  const post = (p, body) =>
    send(p, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const postForm = (p, form) => send(p, { method: 'POST', body: form });

  return { session, get, post, postForm };
}

// --- composición de lo que la vista debe pintar (las mismas reglas del baseline) --------------

const pad = (value) => String(value).padStart(2, '0');

function when(ts) {
  if (ts === null || ts === undefined) return 'sin dato';
  const date = new Date(ts * 1000);
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
  );
}

const absent = (value, fallback) => value ?? fallback;

function endpointCell(host, port) {
  if (host === null || host === undefined) return 'sin dato';
  return port === null || port === undefined ? host : `${host}:${port}`;
}

/** Celda «Prob. IA (ML)» tal como la pinta la consola (`presentation/traffic.mlProbability`). */
function probabilityCell(row) {
  const probability = row.ml_probability ?? {};
  if (
    probability.state !== 'ok' ||
    probability.probability === null ||
    probability.probability === undefined
  ) {
    return 'N/D';
  }
  return probability.probability.toFixed(2);
}

const revisionCell = (revision) =>
  revision === null || revision === undefined || revision === 'empty'
    ? 'vacía (sin reglas)'
    : revision;

/** Una fila de la tabla tal como la compone el baseline (`traffic._row`). */
function expectedRow(decision) {
  const { flow, observed, scope } = decision;
  return [
    when(decision.ts),
    endpointCell(flow.orig_h, flow.orig_p),
    endpointCell(flow.resp_h, flow.resp_p),
    absent(flow.proto, 'sin dato'),
    decision.action,
    absent(decision.rule_id, 'por defecto'),
    `${absent(scope.agent, 'sin dato')} ${scope.provenance}`,
    observed.domain_conflict ? 'SNI≠Host' : absent(observed.domain, 'sin dato'),
    absent(observed.category, 'sin evidencia'),
    probabilityCell(decision),
    absent(flow.direction, 'sin dato'),
    revisionCell(decision.revision),
  ];
}

/** Valor filtrable de una decisión (`services.facets`). */
function facetOf(decision, dimension) {
  const { scope, observed, flow } = decision;
  switch (dimension) {
    case 'scope':
      return `${scope.agent ?? 'sin agente'} (${scope.provenance})`;
    case 'category':
      return observed.category ?? 'sin evidencia';
    case 'action':
      return decision.action;
    case 'rule':
      return decision.rule_id ?? 'por defecto';
    case 'protocol':
      return flow.proto ?? 'sin dato';
    default:
      return flow.direction ?? 'sin dato';
  }
}

const sameRow = (painted, expected) =>
  painted.length === expected.length &&
  painted.every((cell, index) => squash(cell) === squash(expected[index]));

/** Origen de 30 eventos sintéticos del arnés (no es una captura: se declara en el informe). */
function thirtyEvents() {
  const start = 1767225600;
  const events = Array.from({ length: 30 }, (_, index) => ({
    event_id: `harness-${String(index).padStart(2, '0')}`,
    origin: { kind: 'synthetic', source: 'harness:t07' },
    ts: start + index * 0.5,
    orig_h: '10.203.7.2',
    orig_p: 42000 + index,
    resp_h: index % 3 === 0 ? '10.203.7.9' : '10.203.7.1',
    resp_p: 18080,
    proto: index % 2 === 0 ? 'tcp' : 'udp',
    direction: index % 5 === 0 ? 'internal' : 'outbound',
    service: ['http'],
    http_host: index % 3 === 0 ? null : 'fixture',
    scope:
      index % 4 === 0
        ? { agent: 'lab-child', provenance: 'historical', evidence: 'arnés T07' }
        : { agent: 'lab-agent', provenance: 'historical', evidence: 'arnés T07' },
  }));
  return { synthetic: 'ARNÉS T07: 30 eventos sintéticos; IPs de documentación', events };
}

// --- escenarios ------------------------------------------------------------------------------

function scenarios(api) {
  const monitorOf = (sourceId, selection = {}) =>
    api.post('/traffic/monitor', {
      source_id: sourceId,
      ref: selection.ref ?? 'head',
      manifest_agent: selection.manifestAgent ?? true,
      use_model: selection.useModel ?? false,
    });

  return [
    {
      id: 'filtros-por-dimension',
      label: 'Cada uno de los seis filtros recorta lo que el motor devolvió, y el pie lo dice',
      reads: true,
      async run(page, base, checks) {
        await open(page, base, '/');
        await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
        const monitor = await monitorOf(DEFAULT_SOURCE);
        const total = monitor.decisions.length;
        const cases = [];
        for (const [dimension, label] of FILTERS) {
          const values = [
            ...new Set(monitor.decisions.map((decision) => facetOf(decision, dimension))),
          ].sort();
          const value = values.find((candidate) =>
            monitor.decisions.some((decision) => facetOf(decision, dimension) === candidate),
          );
          if (value === undefined) continue;
          const expected = monitor.decisions.filter(
            (decision) => facetOf(decision, dimension) === value,
          );
          await pick(page, dimension, value);
          await page
            .waitForFunction(
              ({ shown, all }) =>
                (document.querySelector('[data-role="table-foot"] span')?.textContent ?? '')
                  .trim()
                  .startsWith(`${shown} de ${all} `),
              { shown: expected.length, all: total },
              { timeout: 15000 },
            )
            .catch(() => undefined);
          const table = await tableRows(page, 'events-table');
          // Control negativo (a): un pie con el total sin filtrar en vez del filtrado, que es lo
          // que pintaría una consola que no aplicase el filtro al recuento.
          if (negative === 'footer-count' && dimension === 'protocol') {
            await page.evaluate((total) => {
              const node = document.querySelector('[data-role="table-foot"] span');
              if (node !== null)
                node.textContent = `${total} de ${total} eventos (filtrados / total)`;
            }, total);
          }
          const foot = await footText(page);
          check(
            checks,
            table !== null && table.rows.length === expected.length,
            `el filtro «${label}» deja ${expected.length} evento(s)`,
            `${table?.rows.length}`,
          );
          check(
            checks,
            foot !== null && foot[0] === expected.length && foot[1] === monitor.decisions.length,
            `el pie de «${label}» dice «${expected.length} de ${monitor.decisions.length}»`,
            JSON.stringify(foot),
          );
          for (const [index, decision] of expected.entries()) {
            const painted = table?.rows[index] ?? [];
            check(
              checks,
              sameRow(painted, expectedRow(decision)),
              `fila ${index} del filtro «${label}» es la decisión del motor`,
              JSON.stringify(painted),
            );
          }
          cases.push({
            dimension,
            label,
            value,
            count: expected.length,
            rows: table?.rows ?? [],
            foot,
          });
          // Se retira el valor para que la dimensión siguiente parta del conjunto completo.
          await page.click(`button[aria-label="Quitar ${value}"]`);
          await page.waitForTimeout(150);
        }
        check(checks, cases.length === FILTERS.length, 'se ejercieron las seis dimensiones');
        facts.filters = cases;
        facts.engine = { source: DEFAULT_SOURCE, decisions: monitor.decisions };
        await page.evaluate(() =>
          document.querySelector('[data-tour-id="events-filters"]')?.scrollIntoView(),
        );
        await settle(page);
      },
    },
    {
      id: 'facetas-servidas',
      label:
        'Las facetas y los recuentos son los que publica el motor, no los que salen de las filas',
      reads: true,
      async run(page, base, checks) {
        await open(page, base, '/');
        await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
        const monitor = await monitorOf(DEFAULT_SOURCE);
        const painted = {};
        for (const [dimension, label] of FILTERS) {
          const served = monitor.facets?.[dimension] ?? [];
          const options = await openFacet(page, dimension);
          await closeFacet(page);
          check(
            checks,
            JSON.stringify(options) === JSON.stringify(served),
            `las opciones de «${label}» son las servidas, en su orden`,
            `${JSON.stringify(options)} != ${JSON.stringify(served)}`,
          );
          painted[dimension] = options ?? [];
        }
        // Control negativo (b): una faceta que el cliente inventaría y el motor no publicó.
        if (negative === 'client-facet') {
          await page.click('[data-testid="filter-protocol"]');
          await page.evaluate(() => {
            const list = document.querySelector('ul[role="listbox"]');
            const item = document.createElement('li');
            item.innerHTML = '<button type="button" role="option">icmp</button>';
            list?.appendChild(item);
          });
          const offered = await page.evaluate(() =>
            Array.from(document.querySelectorAll('ul[role="listbox"] [role="option"]')).map(
              (option) => (option.textContent ?? '').trim(),
            ),
          );
          check(
            checks,
            JSON.stringify(offered) === JSON.stringify(monitor.facets.protocol ?? []),
            'la vista no ofrece una faceta que el motor no publicó',
            JSON.stringify(offered),
          );
          await closeFacet(page);
        }
        const categories = await rowsByLabel(page, 'Categorías');
        const expected = Object.entries(monitor.counts).map(([name, amount]) => [
          name,
          String(amount),
        ]);
        check(
          checks,
          JSON.stringify(categories?.rows.map((row) => [row[0], row[1]])) ===
            JSON.stringify(expected),
          'el recuento por categoría es el del motor, en su orden',
          JSON.stringify(categories?.rows),
        );
        const actions = await rowsByLabel(page, 'Decisiones');
        const expectedActions = ['ALLOW', 'ALERT', 'REVIEW', 'BLOCK'].map((action) => [
          action,
          String(monitor.actions[action] ?? 0),
        ]);
        check(
          checks,
          JSON.stringify(actions?.rows.map((row) => [row[0], row[1]])) ===
            JSON.stringify(expectedActions),
          'el recuento por decisión es el del motor',
          JSON.stringify(actions?.rows),
        );
        facts.facets = { painted, served: monitor.facets, categories: categories?.rows ?? [] };
      },
    },
    {
      id: 'paginacion-30-eventos',
      label: '30 eventos en páginas de 25: pie, control de página y recorte del orden del motor',
      reads: false,
      allowed: ['/api/v1/sources/upload'],
      async run(page, base, checks) {
        const form = new FormData();
        form.append(
          'file',
          new Blob([readFileSync(FIXTURE)], { type: 'application/json' }),
          path.basename(FIXTURE),
        );
        const source = await api.postForm('/sources/upload', form);
        check(checks, typeof source.id === 'string', 'el origen de 30 eventos se cargó', source.id);
        const monitor = await monitorOf(source.id);
        check(checks, monitor.decisions.length === 30, 'el motor evaluó los 30 eventos');

        await open(page, base, `/?fuente=${encodeURIComponent(source.id)}`);
        await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
        const first = await tableRows(page, 'events-table');
        const foot = await footText(page);
        check(checks, first?.rows.length === 25, 'la primera página trae 25 eventos');
        check(
          checks,
          JSON.stringify(foot) === JSON.stringify([30, 30, 1, 2]),
          'el pie dice «30 de 30 eventos» y «Página 1 de 2»',
          JSON.stringify(foot),
        );
        check(
          checks,
          JSON.stringify(first?.columns) === JSON.stringify(COLUMNS),
          'las doce columnas son las del baseline',
        );
        for (const [index, decision] of monitor.decisions.slice(0, 25).entries()) {
          check(
            checks,
            sameRow(first?.rows[index] ?? [], expectedRow(decision)),
            `página 1 · fila ${index} en el orden del motor`,
            JSON.stringify(first?.rows[index]),
          );
        }
        const counted = await footText(page);
        check(
          checks,
          JSON.stringify(counted) === JSON.stringify([30, 30, 1, 2]),
          'el pie declara el total filtrado sobre el total del conjunto',
          JSON.stringify(counted),
        );

        await page.click('[aria-label="Página siguiente"]');
        await page.waitForFunction(
          () =>
            (document.querySelector('[data-panel="panel-traffic"]')?.textContent ?? '').includes(
              'Página 2 de 2',
            ),
          null,
          { timeout: 15000 },
        );
        const second = await tableRows(page, 'events-table');
        check(checks, second?.rows.length === 5, 'la segunda página trae los 5 restantes');
        for (const [index, decision] of monitor.decisions.slice(25).entries()) {
          check(
            checks,
            sameRow(second?.rows[index] ?? [], expectedRow(decision)),
            `página 2 · fila ${index} en el orden del motor`,
            JSON.stringify(second?.rows[index]),
          );
        }
        const input = await page
          .locator('[data-panel="panel-traffic"] input[type="number"]')
          .inputValue();
        check(checks, input === '2', 'el control de página está en 2', input);

        await page.click('[aria-label="Página anterior"]');
        await page.waitForFunction(
          () =>
            (document.querySelector('[data-panel="panel-traffic"]')?.textContent ?? '').includes(
              'Página 1 de 2',
            ),
          null,
          { timeout: 15000 },
        );
        const back = await tableRows(page, 'events-table');
        check(checks, back?.rows.length === 25, 'volver atrás restituye la primera página');
        facts.pagination = {
          source: source.id,
          total: monitor.decisions.length,
          page1: first?.rows ?? [],
          page2: second?.rows ?? [],
          columns: first?.columns ?? [],
        };
        await page.evaluate(() =>
          document.querySelector('[data-panel="panel-traffic"]')?.scrollIntoView(),
        );
        await settle(page);
      },
    },
    {
      id: 'detalle-seis-secciones',
      label: 'Detalle del evento: seis secciones, valores del evento elegido y regla histórica',
      reads: true,
      async run(page, base, checks) {
        await open(page, base, '/');
        await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
        const monitor = await monitorOf(DEFAULT_SOURCE);
        const chosen = monitor.decisions[2];
        await pickOption(page, 'detail-event', chosen.event_id);
        await page.waitForSelector('[data-panel="panel-events-detail"]', { timeout: 30000 });
        await page.waitForSelector('[data-testid="detail-evidence"]', { timeout: 30000 });

        const painted = await page.evaluate(() => {
          const panel = document.querySelector('[data-panel="panel-events-detail"]');
          return {
            sections: Array.from(panel.querySelectorAll('[data-role="section-title"]')).map(
              (node) => node.textContent.replace(/\s+/g, ' ').trim(),
            ),
            labels: Array.from(panel.querySelectorAll('dt')).map((term) =>
              term.textContent.replace(/\s+/g, ' ').trim(),
            ),
            headers: Array.from(panel.querySelectorAll('table thead th')).map((th) =>
              th.textContent.trim(),
            ),
            text: (panel.textContent ?? '').replace(/\s+/g, ' ').trim(),
          };
        });

        check(
          checks,
          JSON.stringify(painted.sections) === JSON.stringify(DETAIL_SECTIONS),
          'las cinco secciones con rótulo son las del baseline, en su orden',
          JSON.stringify(painted.sections),
        );
        check(
          checks,
          painted.headers.includes('Impedimentos y limitaciones'),
          'la tabla de impedimentos conserva su cabecera',
          JSON.stringify(painted.headers),
        );
        for (const fact of [
          chosen.event_id,
          when(chosen.ts),
          `${chosen.flow.orig_h}:${chosen.flow.orig_p}`,
          `${chosen.flow.resp_h}:${chosen.flow.resp_p}`,
          chosen.flow.proto,
          chosen.flow.direction,
          chosen.observed.category,
          chosen.scope.provenance,
          chosen.reason,
          chosen.basis,
          `${chosen.enforcement.state} (sin efecto de red)`,
        ]) {
          check(checks, painted.text.includes(fact), `el detalle declara «${fact}»`);
        }
        // Un evento histórico no se correlaciona con un filtro instalado después.
        check(
          checks,
          painted.text.includes(
            'no correlacionable: evento histórico observado antes de cualquier filtro; la aplicación solo afecta a conexiones nuevas posteriores',
          ),
          'el detalle declara que el evento no es correlacionable con un filtro posterior',
        );
        const evidence = await api.get(
          `/traffic/evidence?source_id=${encodeURIComponent(DEFAULT_SOURCE)}&ref=head` +
            `&manifest_agent=true&use_model=false&event_id=${encodeURIComponent(chosen.event_id)}`,
        );
        const rows = await tableRows(page, 'detail-evidence');
        check(
          checks,
          JSON.stringify(rows?.rows) ===
            JSON.stringify(evidence.classes.map((item) => [item.class, item.basis])),
          'la clasificación de la evidencia es la que resolvió el motor',
          JSON.stringify(rows?.rows),
        );
        facts.detail = {
          event_id: chosen.event_id,
          sections: painted.sections,
          labels: painted.labels,
          headers: painted.headers,
          text: painted.text,
          evidence_rows: rows?.rows ?? [],
        };
        await page.evaluate(() =>
          document.querySelector('[data-panel="panel-events-detail"]')?.scrollIntoView(),
        );
        await settle(page);
      },
    },
    {
      id: 'replay-controles',
      label: 'Replay: iniciar, pausar, reiniciar y velocidad sobre el fotograma del servidor',
      reads: true,
      async run(page, base, checks, record) {
        await open(page, base, '/');
        await page.waitForSelector('[data-testid="replay-summary"]', { timeout: 30000 });
        const monitor = await monitorOf(DEFAULT_SOURCE);

        const read = async () => {
          const rows = await keyValue(page, 'replay-summary');
          const byLabel = Object.fromEntries((rows ?? []).map((row) => [row.label, row.value]));
          return byLabel;
        };
        const initial = await read();
        check(
          checks,
          initial['Estado'] === 'en pausa',
          'el replay arranca en pausa',
          initial['Estado'],
        );
        check(
          checks,
          initial['Tiempo reproducido'] === '0.0 s de 8.0 s (velocidad 5×)',
          'el reloj arranca en 0 s y en la velocidad del baseline',
          initial['Tiempo reproducido'],
        );
        check(
          checks,
          initial['Modo'] === 'MONITOR sobre replay: sin cambios en el firewall',
          'el modo declara que el replay no aplica nada',
          initial['Modo'],
        );

        const framesBefore = record.requests.filter((request) =>
          request.url.includes('/traffic/replay'),
        ).length;
        const startedAt = Date.now();
        await page.click('[data-testid="rp-start"]');
        check(
          checks,
          await page.locator('[data-testid="rp-start"]').isDisabled(),
          'mientras reproduce, «Iniciar» está deshabilitado',
        );
        await page.waitForFunction(
          () =>
            !/^0\.0 s de/.test(
              Array.from(document.querySelectorAll('[data-testid="replay-summary"] dt'))
                .find((term) => term.textContent.includes('Tiempo reproducido'))
                ?.parentElement?.querySelector('dd')?.textContent ?? '',
            ),
          null,
          { timeout: 20000 },
        );
        const running = await read();
        check(checks, running['Estado'] === 'reproduciendo', 'el estado es «reproduciendo»');
        // Un fotograma por segundo de reloj de pared (`run_every=1.0` del baseline), no uno por
        // fotograma del navegador: si el reloj perdiera su cadencia, este presupuesto lo delata.
        const elapsed = Math.max(1000, Date.now() - startedAt);
        const issued =
          record.requests.filter((request) => request.url.includes('/traffic/replay')).length -
          framesBefore;
        const budget = Math.ceil(elapsed / 1000) + 2;
        check(
          checks,
          issued <= budget,
          `el replay no pide más de ${budget} fotogramas en ${elapsed} ms`,
          `${issued} peticiones`,
        );
        facts.replay_request_budget = { elapsed, issued, budget };
        // Y el reloj no puede adelantar al fotograma servido: la posición pintada es la del
        // fotograma, así que nunca supera su duración.
        const clock = /([0-9.]+) s de ([0-9.]+) s/.exec(running['Tiempo reproducido'] ?? '');
        check(
          checks,
          clock !== null && Number(clock[1]) <= Number(clock[2]),
          'el reloj no adelanta al fotograma servido',
          running['Tiempo reproducido'],
        );
        const revealed = await page.locator('[data-panel="panel-events-replay"] tbody tr').count();
        check(checks, revealed > 0, 'el fotograma servido pinta flujos revelados', `${revealed}`);
        await page.click('[data-testid="rp-pause"]');
        const paused = await read();
        check(checks, paused['Estado'] === 'en pausa', 'pausar detiene la reproducción');
        await page.waitForTimeout(1600);
        const still = await read();
        check(
          checks,
          still['Tiempo reproducido'] === paused['Tiempo reproducido'],
          'en pausa el reloj no avanza',
          `${paused['Tiempo reproducido']} → ${still['Tiempo reproducido']}`,
        );

        await pickOption(page, 'rp-speed', '20×');
        const fast = await read();
        check(
          checks,
          fast['Tiempo reproducido'].endsWith('(velocidad 20×)'),
          'la velocidad elegida es la que se declara',
          fast['Tiempo reproducido'],
        );

        await page.click('[data-testid="rp-reset"]');
        const reset = await read();
        check(
          checks,
          /^0\.0 s de/.test(reset['Tiempo reproducido']),
          'reiniciar vuelve al instante 0',
          reset['Tiempo reproducido'],
        );
        // En el instante 0 el motor revela los flujos que comparten el primer `ts`
        // (`services.replay_frame`: `ts - start <= position`), no «ninguno».
        const first = monitor.decisions
          .filter((decision) => decision.ts === monitor.decisions[0].ts)
          .map((decision) => expectedRow(decision))
          .reverse();
        await page
          .waitForFunction(
            (count) =>
              document.querySelectorAll('[data-panel="panel-events-replay"] tbody tr').length ===
              count,
            first.length,
            { timeout: 15000 },
          )
          .catch(() => undefined);
        const zeroRows = await replayRows(page);
        check(
          checks,
          zeroRows.length === first.length,
          'el instante 0 pinta tantos flujos como revela el motor',
          `${zeroRows.length} != ${first.length}`,
        );
        for (const [index, expected] of first.entries()) {
          check(
            checks,
            sameRow(zeroRows[index] ?? [], expected),
            `el flujo revelado en el instante 0 pinta las doce celdas del baseline`,
            JSON.stringify(zeroRows[index]),
          );
        }
        facts.replay = {
          initial,
          running,
          paused,
          afterSpeed: fast,
          reset,
          revealed,
          duration: monitor.decisions.length,
        };
        await page.evaluate(() =>
          document.querySelector('[data-panel="panel-events-replay"]')?.scrollIntoView(),
        );
        await settle(page);
      },
    },
    {
      id: 'estados-vacio-error-obsoleto',
      label: 'Estados: vacío real, error del motor con su código y cálculo obsoleto declarado',
      reads: false,
      allowed: ['/api/v1/rules/', '/api/v1/revisions'],
      async run(page, base, checks) {
        await open(page, base, `/?fuente=${encodeURIComponent(EMPTY_SOURCE)}`);
        await page.waitForSelector('text=La fuente no contiene eventos.', { timeout: 30000 });
        check(
          checks,
          (await page.locator('[data-testid="events-table"]').count()) === 0,
          'sin tráfico no se pinta una tabla vacía',
        );
        check(
          checks,
          (await page.locator('[data-tour-id="events-filters"]').count()) === 0,
          'sin tráfico tampoco se ofrecen filtros sobre nada',
        );

        await open(page, base, `/?fuente=${encodeURIComponent(BROKEN_SOURCE)}`);
        const alert = page.locator('[role="alert"]').first();
        await alert.waitFor({ timeout: 30000 });
        const code = await page
          .locator('[role="alert"] [data-code], [data-code]')
          .first()
          .getAttribute('data-code');
        check(checks, code !== null && code.length > 0, 'el error publica su código estable', code);
        const body = await page.locator('body').textContent();
        check(checks, body.includes(code ?? 'zzz'), 'el código del contrato está visible');
        const states = { stale: [], error: [code] };

        // Obsolescencia: guardar una revisión cambia el digest vigente del cálculo ya pintado.
        await open(page, base, '/');
        await page.waitForSelector('[data-testid="replay-summary"]', { timeout: 30000 });
        const monitor = await monitorOf(DEFAULT_SOURCE);
        await api.post('/rules/blk-demo-blocked/enabled', { enabled: false, expected_version: 4 });
        const saved = await api.post('/revisions', {
          expected_head: monitor.key.ref.ref,
          message: 'T07 · evidencia de cálculo obsoleto',
        });
        check(
          checks,
          saved.revision.id !== monitor.key.ref.ref,
          'se guardó una revisión nueva para mover el digest',
        );
        // Un `MutationObserver` instalado antes de reproducir registra el **primer** instante en que
        // el panel pinta el aviso: con la recuperación rápida el aviso vive milisegundos, así que
        // muestrear el DOM lo perdería (y un muestreo perdido no puede pasar por «sin aviso»).
        await page.evaluate(() => {
          const panel = document.querySelector('[data-panel="panel-events-replay"]');
          const state = { seen: false, tablesAtAlert: -1, rowsAtAlert: -1, text: '' };
          globalThis.__t07Stale = state;
          if (panel === null) return;
          new MutationObserver(() => {
            if (state.seen) return;
            const alerts = panel.querySelectorAll('[role="alert"]');
            if (alerts.length === 0) return;
            state.seen = true;
            state.tablesAtAlert = panel.querySelectorAll('table').length;
            state.rowsAtAlert = panel.querySelectorAll('tbody tr').length;
            state.text = (alerts[0].textContent ?? '').replace(/\s+/g, ' ').trim();
          }).observe(panel, { childList: true, subtree: true, characterData: true });
        });
        await page.click('[data-testid="rp-start"]');
        await page
          .waitForFunction(() => globalThis.__t07Stale?.seen === true, null, { timeout: 30000 })
          .catch(() => undefined);
        const atStale = await page.evaluate(() => globalThis.__t07Stale);
        check(
          checks,
          atStale !== null && atStale.seen && atStale.text.includes('stale'),
          'el servidor contesta `stale`',
          JSON.stringify(atStale),
        );
        // En el instante del aviso no puede haber un fotograma pintado: sería el del cálculo viejo
        // presentado como si fuera el vigente.
        check(
          checks,
          atStale !== null && atStale.seen && atStale.tablesAtAlert === 0,
          'el aviso de obsolescencia no convive con un fotograma pintado',
          JSON.stringify(atStale),
        );
        // Y el aviso **se retira**: la vista relee la identidad, MONITOR se rehace contra la revisión
        // nueva y el fotograma se vuelve a pedir con ese cálculo, así que el panel sale del aviso y
        // pinta el fotograma vigente. Sin esta cadena el panel se quedaba clavado en
        // «reproduciendo · 0.0 s de 0.0 s» con un `stale` permanente (HIGH de la re-revisión de T07):
        // por eso el límite es un fallo, no un aviso.
        const clearedAt = Date.now();
        await page
          .waitForFunction(
            () =>
              document.querySelectorAll('[data-panel="panel-events-replay"] [role="alert"]')
                .length === 0,
            null,
            { timeout: 20000 },
          )
          .catch(() => undefined);
        const recoveryMs = Date.now() - clearedAt;
        check(
          checks,
          recoveryMs <= 15000,
          'el aviso de obsolescencia se retira al rehacer el cálculo (≤ 15 s)',
          `${recoveryMs} ms`,
        );
        const recoveredRows = await replayRows(page);
        const recoveredSummary = await page.locator('[data-testid="replay-summary"]').textContent();
        check(
          checks,
          recoveredRows.length > 0,
          'el panel pinta el fotograma del cálculo vigente',
          `${recoveredRows.length} filas`,
        );
        check(
          checks,
          /de [1-9][0-9]*\.[0-9] s/.test(recoveredSummary ?? ''),
          'la duración del fotograma es la del cálculo vigente, no 0.0 s',
          recoveredSummary ?? '',
        );
        facts.stale_recovery_ms = recoveryMs;
        states.stale = ['stale'];
        facts.states = states;
        facts.stale_digest = { before: monitor.key.ref.digest, after: saved.revision.digest };
      },
    },
  ];
}

// --- ejecución -------------------------------------------------------------------------------

async function main() {
  rmSync(evidence, { recursive: true, force: true });
  mkdirSync(evidence, { recursive: true });
  // El mismo fichero que sube el navegador lo vuelve a subir la comparación con el baseline: la
  // fuente se nombra por el `sha256` del contenido, así que el id tiene que ser el mismo.
  writeFileSync(
    path.join(evidence, 'treinta-eventos.json'),
    `${JSON.stringify(thirtyEvents(), null, 2)}\n`,
  );
  buildIfNeeded();
  prepareState(STATE_DIR);
  const uploads = path.join(STATE_DIR, 'console', 'uploads');
  mkdirSync(uploads, { recursive: true });
  for (const [name, body] of [
    ['0123456789abcdef.json', { synthetic: true, events: [] }],
    ['abcdefabcdef0123.json', { events: [{ bogus: 1 }] }],
  ]) {
    writeFileSync(path.join(uploads, name), JSON.stringify(body));
  }

  const port = await freePort();
  const child = startApi({ port, stateDir: STATE_DIR });
  const base = `http://127.0.0.1:${port}`;
  let browser = null;
  try {
    await waitReady(port, child, STATE_DIR);
    const provenance = await servedProvenance(base);
    if (!provenance.index.on_disk_matches) problems.push('index.html servido ≠ frontend/dist');
    for (const asset of provenance.assets) {
      if (!asset.on_disk_matches) problems.push(`${asset.path} servido ≠ frontend/dist`);
      if (!asset.manifest_matches) problems.push(`${asset.path}: sha256 ≠ aigate-build.json`);
    }
    log(`artefacto servido: ${path.relative(ROOT, provenance.bundle_dir)}`);

    const client = apiClient(base);
    await client.session();
    const list = scenarios(client).filter(
      (scenario) => only === null || only.split(',').includes(scenario.id),
    );

    browser = await chromium.launch({ headless: true, args: BROWSER_ARGS });
    log(`Chromium ${browser.version()}`);

    for (const scenario of list) {
      log(`escenario ${scenario.id}`);
      const context = await browser.newContext({
        viewport: VIEWPORT,
        deviceScaleFactor: 1,
        locale: 'es-ES',
        timezoneId: 'UTC',
        colorScheme: 'dark',
        reducedMotion: 'reduce',
      });
      const page = await context.newPage();
      const record = {
        id: scenario.id,
        label: scenario.label,
        requests: [],
        checks: [],
        problems: [],
        screenshotPath: path.join(evidence, `${scenario.id}.png`),
      };
      const pageErrors = [];
      page.on('request', (request) => {
        record.requests.push({ method: request.method(), url: request.url() });
      });
      page.on('pageerror', (error) => pageErrors.push(String(error)));
      try {
        await scenario.run(page, base, record.checks, record);
        await page.screenshot({ path: record.screenshotPath, animations: 'disabled' });
        record.screenshot = record.screenshotPath;
        const allowed = new Set(scenario.allowed ?? []);
        for (const request of record.requests) {
          if (!MUTATING.has(request.method)) continue;
          const pathname = new URL(request.url).pathname;
          if (READ_POSTS.has(pathname)) continue;
          if ([...allowed].some((prefix) => pathname.startsWith(prefix))) continue;
          check(
            record.checks,
            false,
            `mutación no declarada en un escenario de ${scenario.reads ? 'lectura' : 'escritura declarada'}`,
            `${request.method} ${pathname}`,
          );
        }
        if (pageErrors.length > 0) {
          check(record.checks, false, 'errores de página', pageErrors.join(' | '));
        }
        check(
          record.checks,
          record.requests.length <= REQUESTS_PER_SCENARIO,
          `el escenario no dispara peticiones en bucle (≤ ${REQUESTS_PER_SCENARIO})`,
          `${record.requests.length} peticiones`,
        );
      } catch (error) {
        record.checks.push({ check: 'el escenario se ejecutó', ok: false, detail: String(error) });
        problems.push(`${scenario.id}: ${String(error)}`);
      } finally {
        await context.close();
      }
      record.problems = record.checks.filter((check) => !check.ok).map((check) => check.check);
      results.push(record);
    }
  } finally {
    if (browser !== null) await browser.close().catch(() => undefined);
    await stopApi(child, port).catch((error) => problems.push(String(error)));
    rmSync(STATE_DIR, { recursive: true, force: true });
  }

  const report = {
    ticket: 'T07',
    generated_at_utc: new Date().toISOString(),
    harness: 'frontend/e2e/trafico-detalle.mjs',
    browser: { name: 'chromium', headless: true },
    viewport: VIEWPORT,
    seeded_sources: {
      [EMPTY_SOURCE]: 'fichero sin eventos (estado «sin tráfico»)',
      [BROKEN_SOURCE]: 'fichero ilegible (estado de error del motor)',
    },
    scenarios: results.map((record) => ({
      id: record.id,
      label: record.label,
      screenshot: record.screenshot ?? null,
      checks: record.checks,
      requests: record.requests.map(
        (request) => `${request.method} ${new URL(request.url).pathname}`,
      ),
      problems: record.problems,
    })),
    columns: COLUMNS,
    engine: facts.engine ?? null,
    filters: facts.filters ?? null,
    facets: facts.facets ?? null,
    pagination: facts.pagination ?? null,
    detail_labels: facts.detail?.labels ?? null,
    detail_titles: facts.detail?.sections ?? null,
    detail_table_headers: facts.detail?.headers ?? null,
    detail_text: facts.detail?.text ?? null,
    detail_event_id: facts.detail?.event_id ?? null,
    replay: facts.replay ?? null,
    states: facts.states ?? null,
    stale_recovery_ms: facts.stale_recovery_ms ?? null,
    replay_request_budget: facts.replay_request_budget ?? null,
    problems,
  };
  writeFileSync(path.join(evidence, 'trafico-report.json'), `${JSON.stringify(report, null, 2)}\n`);

  const lines = [
    '# T07 — evidencia en navegador real: filtros, facetas, paginación, detalle y replay',
    '',
    `Generado: ${report.generated_at_utc} · arnés \`${report.harness}\` · Chromium (headless) ${VIEWPORT.width}×${VIEWPORT.height}`,
    '',
    '| Escenario | Comprobaciones | Fallos | Captura |',
    '|---|---|---|---|',
    ...results.map(
      (record) =>
        `| ${record.id} | ${record.checks.filter((c) => c.ok).length}/${record.checks.length} | ${record.problems.length} | \`${path.basename(record.screenshot ?? '—')}\` |`,
    ),
    '',
    problems.length === 0
      ? 'Sin problemas: cada filtro recortó las decisiones del motor, las facetas y los recuentos son los servidos, la paginación respetó 25 por página y el orden del motor, el detalle pintó sus secciones con los valores del evento elegido y el replay obedeció a sus cuatro controles sin emitir ninguna escritura.'
      : `## Problemas (${problems.length})\n\n${problems.map((problem) => `- ${problem}`).join('\n')}`,
    '',
  ];
  writeFileSync(path.join(evidence, 'trafico-report.md'), lines.join('\n'));

  log(
    `${results.length} escenarios · ${results.reduce((total, record) => total + record.checks.length, 0)} comprobaciones · ${problems.length} problema(s)`,
  );
  if (problems.length > 0) {
    for (const problem of problems.slice(0, 25)) log(`  - ${problem}`);
    process.exitCode = 1;
  }
}

await main();
