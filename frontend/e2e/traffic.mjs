#!/usr/bin/env node
/**
 * Evidencia en navegador real de la vista Tráfico (`browser` del ticket T06).
 *
 *   node e2e/traffic.mjs [--evidence-dir DIR] [--only id,id] [--negative <control>]
 *
 * Qué hace, con código de salida real:
 *  1. compila el frontend si el artefacto está atrasado y arranca el stack **real** (`python -m
 *     aigate.api` sirviendo `frontend/dist`) sobre una copia del almacén demo, con dos fuentes
 *     sembradas en el directorio de estado: una sin eventos (estado «sin tráfico») y otra ilegible
 *     (estado de error del motor). No hay mocks: el navegador habla con la API de verdad;
 *  2. recorre cada escenario declarado abajo y comprueba, en Chromium, lo que la vista **pinta**
 *     frente a lo que la API **devuelve** para la misma selección —filas, cabeceras, contadores,
 *     huellas, evidencia del evento y estados—; una celda, un rótulo o un estado ausente es un
 *     fallo;
 *  3. vigila la red de cada escenario: una mutación no declarada (POST/PUT/PATCH/DELETE fuera de
 *     la lista blanca) hace fallar el arnés, igual que un cero falso donde toca un estado;
 *  4. guarda una captura por escenario en `<evidencia>/<escenario>.png` y escribe
 *     `traffic-report.json` / `traffic-report.md`; sale con 1 si algo falla;
 *  5. con `--negative` ejecuta un **control negativo** (ocultar el estado «sin modelo» o provocar
 *     una mutación dentro de un escenario de lectura) y tiene que salir con 1.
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

const DEFAULT_EVIDENCE = '/home/kali/Development/.aigate-evidence/T06/browser';
const STATE_DIR = '/tmp/aigate-t06-traffic';
const VIEWPORT = { width: 1440, height: 900 };
/** Fuentes sembradas en el directorio de estado del arnés (nombradas por su contenido). */
const EMPTY_SOURCE = 'upload:0123456789abcdef.json';
const BROKEN_SOURCE = 'upload:abcdefabcdef0123.json';
const DEFAULT_SOURCE = 'fixture:events-lab-e7.json';
const OTHER_SOURCE = 'fixture:events-sni.json';
/** `POST /traffic/monitor` es una lectura por contrato: no cuenta como mutación. */
const READ_POSTS = new Set(['/api/v1/traffic/monitor']);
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
  'Score ML',
  'Dirección',
  'Revisión',
];
/** Los cinco estados del mandato, con la etiqueta que pinta la consola. */
const CAPABILITY_STATES = [
  'implementada',
  'disponible',
  'no disponible',
  'no soportada',
  'no validada',
];

const args = process.argv.slice(2);
function option(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
}
const evidence = option('evidence-dir', DEFAULT_EVIDENCE);
const only = option('only', null);
const negative = option('negative', null);

const problems = [];
const results = [];
let facts = null;

function check(list, ok, message, detail) {
  list.push({ check: message, ok, detail: detail ?? null });
  if (!ok)
    problems.push(detail === undefined || detail === null ? message : `${message}: ${detail}`);
}

const squash = (value) => String(value).replace(/\s+/g, '');

/** Espera a que la carga asíncrona se asiente (fuentes y geometría estable). */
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
 * Abre un combobox y devuelve sus opciones (`value` y rótulo pintado), y lo cierra con Escape.
 *
 * Las opciones de un combobox solo existen mientras está desplegado: es la única forma de leer lo
 * que el control ofrece sin elegir nada. La marca de la opción vigente se descarta del rótulo.
 */
async function readOptions(page, testId) {
  const trigger = page.getByTestId(testId);
  await trigger.click();
  const options = await trigger.evaluate((element) =>
    Array.from(element.parentElement?.querySelectorAll('[role="option"]') ?? []).map((option) => ({
      value: option.dataset.value ?? '',
      label: (option.textContent ?? '').replace('✓', '').trim(),
    })),
  );
  await page.keyboard.press('Escape');
  await trigger.locator('xpath=..').getByRole('listbox').waitFor({ state: 'detached' });
  return options;
}

/**
 * Valor vigente que publica un combobox de la consola.
 *
 * El disparador no guarda el valor elegido y las opciones solo existen desplegado: se abre, se lee
 * el `data-value` de la opción marcada y se cierra con Escape (el disparador recupera el foco).
 */
async function selectedValue(page, testId) {
  const trigger = page.getByTestId(testId);
  await trigger.click();
  const value = await trigger.evaluate(
    (element) =>
      element.parentElement?.querySelector('[role="option"][aria-selected="true"]')?.dataset
        .value ?? null,
  );
  await page.keyboard.press('Escape');
  await trigger.locator('xpath=..').getByRole('listbox').waitFor({ state: 'detached' });
  return value;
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

/** Filas de la primera tabla de un panel (`data-panel`). */
async function tableRowsInPanel(page, panelId) {
  return page.evaluate((panelId) => {
    const panel = document.querySelector(`[data-panel="${panelId}"]`);
    const table = panel === null ? null : panel.querySelector('table');
    if (table === null) return null;
    return {
      columns: Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent.trim()),
      rows: Array.from(table.querySelectorAll('tbody tr')).map((tr) =>
        Array.from(tr.querySelectorAll('td')).map((cell) =>
          (cell.textContent ?? '').replace(/\s+/g, ' ').trim(),
        ),
      ),
    };
  }, panelId);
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

/** Secciones del panel de detalle, en el orden del DOM. */
async function detailSections(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-panel="panel-events-detail"]');
    if (panel === null) return null;
    const nodes = Array.from(panel.querySelectorAll('[data-role="section-title"]'));
    return nodes.map((node) => node.textContent.replace(/\s+/g, ' ').trim());
  });
}

async function labelsOf(page, panelId) {
  return page.evaluate((panelId) => {
    const node = document.querySelector(`[data-panel="${panelId}"]`);
    if (node === null) return null;
    return Array.from(node.querySelectorAll('dt')).map((term) =>
      term.textContent.replace(/\s+/g, ' ').trim(),
    );
  }, panelId);
}

// --- cliente de la API (la autoridad con la que se compara la vista) --------------------------

function apiClient(base) {
  let cookie = '';
  let header = '';
  let token = '';
  const url = (p) => `${base}/api/v1${p}`;

  async function session() {
    const response = await fetch(url('/session'), { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`/session respondió ${response.status}`);
    const setCookie = response.headers.get('set-cookie') ?? '';
    cookie = setCookie.split(';')[0];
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

  async function post(p, body) {
    if (token === '') await session();
    const response = await fetch(url(p), {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        cookie,
        [header]: token,
        origin: base,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const code = payload?.error?.code ?? `http_${response.status}`;
      throw new Error(`POST ${p} respondió ${response.status} (${code})`);
    }
    return payload;
  }

  return { session, get, post };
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

const absent = (value, fallback) => (value === null || value === undefined ? fallback : value);

function endpointCell(host, port) {
  if (host === null || host === undefined) return 'sin dato';
  return port === null || port === undefined ? host : `${host}:${port}`;
}

function scoreCell(ml) {
  if (ml.status !== 'ok' || ml.score === null) return ml.status;
  return ml.score.toFixed(3);
}

function revisionCell(revision) {
  return revision === null || revision === undefined || revision === 'empty'
    ? 'vacía (sin reglas)'
    : revision;
}

/** Una fila de la tabla tal como la compone el baseline (`traffic._row`). */
function expectedRow(decision) {
  const { flow, observed, scope, ml } = decision;
  return [
    when(decision.ts),
    endpointCell(flow.orig_h, flow.orig_p),
    endpointCell(flow.resp_h, flow.resp_p),
    absent(flow.proto, 'sin dato'),
    decision.action,
    absent(decision.rule_id, 'por defecto'),
    // Sin agente el baseline pinta la evidencia ausente (`theme.cell`), no «sin agente»: ese
    // texto es el de la faceta de ámbito, que es otra superficie.
    `${absent(scope.agent, 'sin dato')} ${scope.provenance}`,
    observed.domain_conflict ? 'SNI≠Host' : absent(observed.domain, 'sin dato'),
    // La celda de la tabla es `theme.cell(None)` del baseline (`dashboard/theme.py: ABSENT`),
    // que escribe «sin dato»; «sin evidencia» es el valor filtrable de la faceta de categoría,
    // que es otra superficie (`services.facets`).
    absent(observed.category, 'sin dato'),
    scoreCell(ml),
    absent(flow.direction, 'sin dato'),
    revisionCell(decision.revision),
  ];
}

const sameRow = (painted, expected) =>
  painted.length === expected.length &&
  painted.every((cell, index) => squash(cell) === squash(expected[index]));

// --- escenarios ------------------------------------------------------------------------------

function scenarios(api) {
  /** MONITOR y evidencia tal como los publica el servidor para la misma selección. */
  const monitorOf = (selection) =>
    api.post('/traffic/monitor', {
      source_id: selection.sourceId,
      ref: selection.ref ?? 'head',
      manifest_agent: selection.manifestAgent ?? true,
      use_model: selection.useModel ?? false,
    });

  const evidenceOf = (selection, eventId) =>
    api.get(
      `/traffic/evidence?source_id=${encodeURIComponent(selection.sourceId)}` +
        `&ref=${encodeURIComponent(selection.ref ?? 'head')}` +
        `&manifest_agent=true&use_model=${selection.useModel === true}` +
        `&event_id=${encodeURIComponent(eventId)}`,
    );

  return [
    {
      id: 'salud-y-capacidades',
      label: 'Salud, identificación de la instancia y capacidades con sus estados',
      reads: true,
      async run(page, base, checks) {
        await open(page, base, '/');
        await page.waitForSelector('[data-testid="system-identity"]', { timeout: 30000 });
        await page.waitForSelector('[data-testid="capabilities-table"] tbody tr', {
          timeout: 30000,
        });
        const health = await api.get('/system/health');
        const capabilities = await api.get('/system/capabilities');
        const identity = await keyValue(page, 'system-identity');
        const identityText = JSON.stringify(identity);
        check(
          checks,
          identityText.includes(health.instance_id),
          'la instancia es la de /system/health',
        );
        check(checks, identityText.includes(health.version), 'la versión es la de /system/health');
        check(
          checks,
          identityText.includes(health.api_version),
          'la versión del contrato es la de /system/health',
        );

        const table = await tableRows(page, 'capabilities-table');
        check(checks, table !== null, 'la tabla de capacidades existe');
        check(
          checks,
          table?.rows.length === capabilities.capabilities.length,
          'una fila por responsabilidad publicada',
          `${table?.rows.length} != ${capabilities.capabilities.length}`,
        );
        const states = (table?.rows ?? []).map((row) => row[2]);
        for (const state of states) {
          check(
            checks,
            CAPABILITY_STATES.includes(state),
            `estado de capacidad publicado: ${state}`,
          );
        }
        const reasons = (table?.rows ?? []).map((row) => row[3]);
        check(
          checks,
          reasons.every((reason) => reason.length > 0),
          'toda capacidad declara motivo o «sin motivo publicado»',
        );
        const systemText = await page.locator('[data-panel="panel-system"]').textContent();
        check(
          checks,
          squash(systemText).includes(`Plataforma${capabilities.platform}`) &&
            squash(systemText).includes(`transporte${capabilities.transport}`),
          'la plataforma y el transporte declarados son los de /system/capabilities',
          `${capabilities.platform}/${capabilities.transport}`,
        );
        await page.evaluate(() =>
          document.querySelector('[data-panel="panel-system"]')?.scrollIntoView(),
        );
        await settle(page);
      },
    },
    {
      id: 'descubrimiento-y-seleccion',
      label: 'Descubrimiento de fuentes del servidor y selección real de otra fuente',
      reads: true,
      async run(page, base, checks) {
        await open(page, base, '/');
        await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
        const sources = await api.get('/sources');
        const options = await readOptions(page, 'src-id');
        check(
          checks,
          options.length === sources.length,
          'el desplegable lista exactamente las fuentes publicadas',
          `${options.length} != ${sources.length}`,
        );
        for (const source of sources) {
          check(
            checks,
            options.some((option) => option.value === source.id && option.label === source.label),
            `fuente publicada en el desplegable: ${source.id}`,
          );
        }

        await pickOption(page, 'src-id', OTHER_SOURCE);
        await page.waitForFunction(
          () => new URLSearchParams(window.location.search).get('fuente') !== null,
          null,
          { timeout: 15000 },
        );
        await page.waitForFunction(
          () => document.querySelectorAll('[data-testid="events-table"] tbody tr').length === 3,
          null,
          { timeout: 30000 },
        );
        const monitor = await monitorOf({ sourceId: OTHER_SOURCE });
        const table = await tableRows(page, 'events-table');
        check(
          checks,
          table?.rows.length === monitor.decisions.length,
          'la tabla pasa a tener las filas de la fuente elegida',
          `${table?.rows.length} != ${monitor.decisions.length}`,
        );
        for (const [index, decision] of monitor.decisions.entries()) {
          check(
            checks,
            sameRow(table.rows[index] ?? [], expectedRow(decision)),
            `fila ${index} de ${OTHER_SOURCE} igual a la del motor`,
            JSON.stringify(table.rows[index]),
          );
        }
        check(
          checks,
          (await selectedValue(page, 'src-id')) === OTHER_SOURCE,
          'la selección vive en la URL y el desplegable la refleja',
        );
        const foot = await page.locator('text=/eventos \\(filtrados \\/ total\\)/').textContent();
        check(
          checks,
          squash(foot).startsWith(`${monitor.decisions.length}de`),
          'pie con el total servido',
          foot,
        );
      },
    },
    {
      id: 'subida-y-deduplicacion',
      label: 'Subida validada y deduplicación por sha256 (mismo contenido, un solo origen)',
      reads: false,
      allowed: ['/api/v1/sources/upload'],
      async run(page, base, checks) {
        await open(page, base, '/');
        await page.waitForSelector('[data-testid="upload-events"]', { timeout: 30000 });
        const before = (await api.get('/sources')).length;
        const file = path.join(STATE_DIR, 'events-arnes.json');
        const events = {
          synthetic: true,
          events: [0, 1, 2, 3].map((index) => ({
            event_id: `arnes-${index}`,
            origin: { kind: 'synthetic', source: 'arnes' },
            ts: 1767225600 + index,
            orig_h: '10.203.7.2',
            orig_p: 42000 + index,
            resp_h: '10.203.7.1',
            resp_p: 18080,
            proto: 'tcp',
            direction: 'outbound',
            service: ['http'],
            http_host: 'arnes',
            scope: { agent: 'lab-agent', provenance: 'declared', evidence: 'arnés T06' },
          })),
        };
        writeFileSync(file, JSON.stringify(events));

        await page.setInputFiles('[data-testid="upload-events"]', file);
        await page.waitForSelector('[data-testid="upload-notice"][data-code="source_created"]', {
          timeout: 30000,
        });
        const published = await api.get('/sources');
        const created = published.find(
          (source) =>
            source.kind === 'upload' &&
            !source.id.includes('0123456789abcdef') &&
            !source.id.includes('abcdefabcdef0123'),
        );
        check(
          checks,
          created !== undefined,
          'el servidor publica la fuente creada',
          published.map((source) => `${source.kind}·${source.id}`).join(' '),
        );
        check(
          checks,
          (await api.get('/sources')).length === before + 1,
          'la subida válida añade exactamente un origen',
        );
        check(
          checks,
          (await selectedValue(page, 'src-id')) === created?.id,
          'la consola selecciona la fuente recién cargada',
        );

        // El mismo contenido con otro nombre: la deduplicación es por sha256, no por nombre.
        const twin = path.join(STATE_DIR, 'events-arnes-copia.json');
        writeFileSync(twin, readFileSync(file));
        await page.setInputFiles('[data-testid="upload-events"]', twin);
        await page.waitForSelector('[data-testid="upload-notice"][data-code="source_duplicate"]', {
          timeout: 30000,
        });
        check(
          checks,
          (await api.get('/sources')).length === before + 1,
          'el mismo sha256 no crea un segundo origen',
        );
        const notice = await page.locator('[data-testid="upload-notice"]').textContent();
        // La etiqueta publicada nombra el fichero por su contenido (`<sha256>.json`): es el id
        // de la fuente sin el prefijo de su tipo.
        const key = (created?.id ?? '').split(':')[1] ?? '';
        check(
          checks,
          key !== '' && squash(notice).includes(key),
          'el mensaje nombra la fuente única',
          `${key} · ${notice}`,
        );
        check(
          checks,
          squash(notice).includes('source_duplicate'),
          'el mensaje declara la deduplicación',
          notice,
        );
        const monitors = (await api.get('/sources')).filter((source) => source.id === created?.id);
        check(checks, monitors.length === 1, 'un solo id por contenido (sha256)');
      },
    },
    {
      id: 'monitor-con-datos',
      label: 'MONITOR con datos: filas, conteos, acciones, revisión y huellas servidas',
      reads: true,
      async run(page, base, checks) {
        await open(page, base, '/');
        await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
        await page.waitForSelector('[data-testid="source-identity"]', { timeout: 30000 });
        const monitor = await monitorOf({ sourceId: DEFAULT_SOURCE });
        const table = await tableRows(page, 'events-table');

        check(checks, table !== null, 'la tabla de eventos existe');
        check(
          checks,
          JSON.stringify(table?.columns) === JSON.stringify(COLUMNS),
          'las doce cabeceras son las del baseline, en su orden',
          JSON.stringify(table?.columns),
        );
        check(
          checks,
          table?.rows.length === monitor.decisions.length,
          'una fila por evento evaluado por el motor',
          `${table?.rows.length} != ${monitor.decisions.length}`,
        );
        for (const [index, decision] of monitor.decisions.entries()) {
          const painted = table.rows[index] ?? [];
          check(
            checks,
            sameRow(painted, expectedRow(decision)),
            `fila ${index} pinta la decisión del motor`,
            `${JSON.stringify(painted)} != ${JSON.stringify(expectedRow(decision))}`,
          );
        }

        const identity = await keyValue(page, 'source-identity');
        const identityText = JSON.stringify(identity);
        check(
          checks,
          identityText.includes(monitor.key.source),
          'la huella de la fuente es la servida',
        );
        check(
          checks,
          identityText.includes(monitor.key.ref.digest),
          'el digest de la revisión es el servido',
        );
        check(
          checks,
          identityText.includes(monitor.key.ref.ref),
          'la revisión evaluada es la servida',
        );

        const summary = await keyValue(page, 'policy-summary');
        const summaryText = JSON.stringify(summary);
        check(checks, summaryText.includes(monitor.unit), 'la unidad es la que publica el motor');
        check(
          checks,
          summaryText.includes(`${monitor.events} / ${monitor.decisions.length}`),
          'total / filtrado coincide con la respuesta',
          summaryText,
        );
        check(
          checks,
          summaryText.includes(`ninguno (${monitor.effective_state})`),
          'el efecto de red es el estado efectivo publicado',
        );
        check(
          checks,
          summaryText.includes(
            Object.entries(monitor.ml.states)
              .map(([state, amount]) => `${state}: ${amount}`)
              .join(', '),
          ),
          'el estado ML del resumen es el publicado',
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

        const categories = await rowsByLabel(page, 'Categorías');
        const expectedCategories = Object.entries(monitor.counts).map(([name, amount]) => [
          name,
          String(amount),
        ]);
        check(
          checks,
          JSON.stringify(categories?.rows.map((row) => [row[0], row[1]])) ===
            JSON.stringify(expectedCategories),
          'el recuento por categoría es el del motor, en su orden',
          JSON.stringify(categories?.rows),
        );

        const observedMetric = await page
          .locator('article', { has: page.locator('text=FLUJOS OBSERVADOS') })
          .first()
          .textContent();
        check(
          checks,
          squash(observedMetric).includes(`${monitor.events}filtrados`),
          'la tira de métricas publica el total servido y el filtrado',
          observedMetric,
        );
        const blockMetric = await page
          .locator('article', { has: page.locator('text=DECISIONES BLOCK') })
          .first()
          .textContent();
        check(
          checks,
          squash(blockMetric).includes(
            `${monitor.actions.BLOCK ?? 0}ALLOW${monitor.actions.ALLOW ?? 0}`,
          ) || squash(blockMetric).includes(`${monitor.actions.BLOCK ?? 0}`),
          'la tarjeta de BLOCK usa el recuento servido',
          blockMetric,
        );
        const chips = await page.locator('[data-tour-id="topbar-chips"]').textContent();
        check(checks, chips.includes('MODO MONITOR'), 'chip de modo MONITOR');
        check(checks, chips.includes('FIXTURE SINTÉTICO'), 'chip del tipo de fuente');
        check(
          checks,
          chips.includes('LOOPBACK · SIN PRIVILEGIOS'),
          'chip de ámbito sin privilegios',
        );

        const foot = await page.locator('text=/eventos \\(filtrados \\/ total\\)/').textContent();
        check(
          checks,
          squash(foot) ===
            `${monitor.decisions.length}de${monitor.decisions.length}eventos(filtrados/total)`,
          'el pie declara filtrados / total',
          foot,
        );

        facts = {
          ...(facts ?? {}),
          columns: table.columns,
          scenario_rows: table.rows,
          categories: categories.rows.map((row) => [row[0], Number(row[1])]),
        };

        // Control negativo (b): una escritura provocada **dentro** del escenario de lectura. No se
        // fabrica ningún fallo: la petición sale de la página, el vigilante de red la apunta y el
        // guardia de mutaciones del arnés la declara por su camino normal.
        if (negative === 'mutation') {
          await page.evaluate(() =>
            fetch('/api/v1/system/health', { method: 'POST' }).catch(() => undefined),
          );
          await page.waitForTimeout(300);
        }
      },
    },
    {
      id: 'detalle-evidencia-y-traza',
      label: 'Detalle: evidencia determinista, evidencia ML, clasificación servida y traza',
      reads: true,
      async run(page, base, checks) {
        await open(page, base, '/');
        await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
        const monitor = await monitorOf({ sourceId: DEFAULT_SOURCE });
        const first = monitor.decisions[0];
        await pickOption(page, 'detail-event', first.event_id);
        await page.waitForSelector('[data-panel="panel-events-detail"]', { timeout: 30000 });
        await page.waitForSelector('[data-testid="detail-evidence"]', { timeout: 30000 });

        const deterministicText = await page
          .locator('[data-panel="panel-events-detail"]')
          .textContent();
        for (const fact of [
          first.event_id,
          when(first.ts),
          `${first.flow.orig_h}:${first.flow.orig_p}`,
          `${first.flow.resp_h}:${first.flow.resp_p}`,
          first.flow.proto,
          first.flow.direction,
          first.observed.category,
          first.scope.agent,
          first.scope.provenance,
          first.reason,
        ]) {
          check(
            checks,
            squash(deterministicText).includes(squash(fact)),
            `el detalle declara «${fact}»`,
          );
        }

        const evidence = await evidenceOf({ sourceId: DEFAULT_SOURCE }, first.event_id);
        const evidenceTable = await tableRows(page, 'detail-evidence');
        check(
          checks,
          JSON.stringify(evidenceTable?.rows) ===
            JSON.stringify(evidence.classes.map((item) => [item.class, item.basis])),
          'la clasificación de la evidencia es la que resolvió el servidor',
          JSON.stringify(evidenceTable?.rows),
        );

        const ml = await keyValue(page, 'detail-ml');
        const mlText = JSON.stringify(ml);
        check(checks, mlText.includes(first.ml.status), 'el estado ML del evento es el publicado');
        check(
          checks,
          !/\b\d\.\d{3,4}\b/.test(mlText),
          'sin puntuación del modelo no se pinta ningún número',
          mlText,
        );

        await page.locator('[data-testid="trace"] summary').click();
        await page.waitForSelector('[data-testid="trace"] pre', { timeout: 15000 });
        const trace = await page.locator('[data-testid="trace"] pre').textContent();
        for (const step of first.trace) {
          check(checks, trace.includes(step.rule_id), `la traza incluye la regla ${step.rule_id}`);
        }

        const sections = await detailSections(page);
        const labels = await labelsOf(page, 'panel-events-detail');
        const headers = await page.evaluate(() => {
          const panel = document.querySelector('[data-panel="panel-events-detail"]');
          return panel === null
            ? null
            : Array.from(panel.querySelectorAll('table thead th')).map((th) =>
                th.textContent.trim(),
              );
        });
        check(checks, (sections ?? []).length >= 5, 'el detalle conserva sus secciones');
        check(checks, (labels ?? []).length >= 28, 'el detalle conserva sus rótulos');
        facts = {
          ...(facts ?? {}),
          detail_titles: sections,
          detail_labels: labels,
          detail_table_headers: headers,
        };
        await page.evaluate(() =>
          document
            .querySelector('[data-panel="panel-events-detail"]')
            ?.scrollIntoView({ block: 'start' }),
        );
        await settle(page);
      },
    },
    {
      id: 'replay-con-huella',
      label: 'Replay: fotograma servido, límites del reloj y huella que viaja en la petición',
      reads: true,
      async run(page, base, checks, scenario) {
        await open(page, base, '/');
        await page.waitForSelector('[data-testid="replay-summary"]', { timeout: 30000 });
        const monitor = await monitorOf({ sourceId: DEFAULT_SOURCE });
        const frames = scenario.requests.filter((request) =>
          request.url.includes('/traffic/replay'),
        );
        check(checks, frames.length > 0, 'el fotograma se pide al servidor');
        const stamped = frames.find(
          (request) =>
            request.url.includes('source_fingerprint=') && request.url.includes('ref_digest='),
        );
        check(checks, stamped !== undefined, 'la petición de replay lleva la huella vista');
        check(
          checks,
          stamped !== undefined && stamped.url.includes(`source_fingerprint=${monitor.key.source}`),
          'la huella de la fuente es la del cálculo',
        );
        check(
          checks,
          stamped !== undefined && stamped.url.includes(`ref_digest=${monitor.key.ref.digest}`),
          'el digest es el de la revisión evaluada',
        );

        await page.click('[data-testid="rp-start"]');
        await page.waitForFunction(
          () => document.querySelectorAll('[data-panel="panel-events-replay"] tbody tr').length > 0,
          null,
          { timeout: 30000 },
        );
        const summary = await page.locator('[data-testid="replay-summary"]').textContent();
        check(
          checks,
          squash(summary).includes('de6'),
          'el pie declara flujos reproducidos / total',
          summary,
        );
        check(checks, summary.includes('velocidad 5×'), 'la velocidad es la del control', summary);
        check(
          checks,
          /reproduciendo|terminado|en pausa/.test(summary),
          'el estado del replay se declara',
          summary,
        );
        const painted = await tableRowsInPanel(page, 'panel-events-replay');
        for (const row of painted?.rows ?? []) {
          check(checks, row.length === COLUMNS.length, 'las filas del replay tienen 12 celdas');
        }
        await page.evaluate(() =>
          document.querySelector('[data-panel="panel-events-replay"]')?.scrollIntoView(),
        );
        await settle(page);
      },
    },
    {
      id: 'sin-modelo',
      label: 'Estado sin score: el motor declara por qué no puntúa y no se pintan ceros falsos',
      reads: true,
      async run(page, base, checks) {
        await open(page, base, '/');
        await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
        const monitor = await monitorOf({ sourceId: DEFAULT_SOURCE, useModel: true });
        const states = Object.keys(monitor.ml.states);
        // El bundle del clasificador viaja con el proyecto, así que el motor ya no publica
        // «absent»: con estos eventos publica «no_features» (no tienen filas de features que
        // puntuar). Lo que se comprueba es lo que importa: que declare un estado y nunca un cero.
        check(
          checks,
          states.length > 0 && states.every((state) => state !== 'ok'),
          'el motor publicó el estado que explica la falta de score',
          states.join(','),
        );
        const statuses = monitor.decisions.map((decision) => decision.ml.status);

        await page.click('[data-testid="use-model"]');
        await page.waitForFunction(
          () =>
            document.querySelector('[data-testid="use-model"]')?.getAttribute('aria-checked') ===
            'true',
          null,
          { timeout: 15000 },
        );
        // La columna se espera a que declare el estado servido: no se mide el resultado anterior.
        await page.waitForFunction(
          (expected) => {
            const cells = Array.from(
              document.querySelectorAll('[data-testid="events-table"] tbody tr td:nth-child(10)'),
            ).map((cell) => (cell.textContent ?? '').trim());
            return (
              cells.length === expected.length &&
              cells.every((cell, index) => cell === expected[index])
            );
          },
          statuses,
          { timeout: 30000 },
        );
        // Control negativo (a): si el estado «sin modelo» desapareciera de la vista —aquí, con un
        // cero falso en la columna del score— la comprobación siguiente tiene que detectarlo.
        if (negative === 'hide-no-model') {
          await page.evaluate(() => {
            for (const cell of document.querySelectorAll(
              '[data-testid="events-table"] tbody tr td:nth-child(10)',
            )) {
              cell.textContent = '0.000';
            }
          });
        }

        const table = await tableRows(page, 'events-table');
        for (const [index, decision] of monitor.decisions.entries()) {
          const painted = table.rows[index] ?? [];
          check(
            checks,
            sameRow(painted, expectedRow(decision)),
            `fila ${index} con el modelo ausente igual a la del motor`,
            JSON.stringify(painted),
          );
          check(
            checks,
            painted[9] === decision.ml.status,
            `la columna Score ML declara el estado «${decision.ml.status}», no un cero`,
            painted[9],
          );
        }

        const identity = JSON.stringify(await keyValue(page, 'source-identity'));
        const served = states[0] ?? '';
        check(
          checks,
          served !== '' && identity.includes(served),
          'la identidad del modelo declara el estado servido',
          identity,
        );
        const reason = monitor.ml.reasons[0];
        check(
          checks,
          (await page.locator(`text=${reason.slice(0, 40)}`).count()) > 0,
          'el motivo del modelo se publica como aviso',
        );

        await pickOption(page, 'detail-event', monitor.decisions[0].event_id);
        await page.waitForSelector('[data-testid="detail-ml"]', { timeout: 30000 });
        const ml = await keyValue(page, 'detail-ml');
        const threshold = ml.find((row) => row.label === 'Clase / umbral');
        check(
          checks,
          threshold?.value === 'sin dato',
          'sin clase ni umbral la fila se declara «sin dato»',
          JSON.stringify(threshold),
        );
        check(
          checks,
          !/0 \/ 0\.000/.test(JSON.stringify(ml)),
          'no se pinta el cero falso «0 / 0.000»',
          JSON.stringify(ml),
        );
        check(
          checks,
          !/\b0\.0000\b/.test(JSON.stringify(ml)),
          'no se pinta una puntuación inventada',
          JSON.stringify(ml),
        );
        await page.evaluate(() =>
          document.querySelector('[data-panel="panel-side-source"]')?.scrollIntoView(),
        );
        await settle(page);
      },
    },
    {
      id: 'sin-trafico',
      label: 'Estado sin tráfico: la fuente publicada no tiene eventos',
      reads: true,
      async run(page, base, checks) {
        const monitor = await monitorOf({ sourceId: EMPTY_SOURCE });
        check(checks, monitor.decisions.length === 0, 'el motor no evaluó ningún evento');
        await open(page, base, `/?fuente=${encodeURIComponent(EMPTY_SOURCE)}`);
        await page.waitForSelector('text=La fuente no contiene eventos.', { timeout: 30000 });
        check(checks, true, 'la vista declara que la fuente no contiene eventos');
        check(
          checks,
          (await page.locator('[data-testid="events-table"]').count()) === 0,
          'no se pinta una tabla de eventos vacía',
        );
        const observedMetric = await page
          .locator('article', { has: page.locator('text=FLUJOS OBSERVADOS') })
          .first()
          .textContent();
        check(
          checks,
          squash(observedMetric).includes('0'),
          'la tira de métricas publica un cero real (hay cálculo, sin eventos)',
          observedMetric,
        );
      },
    },
    {
      id: 'fuente-ausente',
      label: 'Estado de error de selección: la fuente pedida ya no está publicada',
      reads: true,
      async run(page, base, checks) {
        await open(page, base, '/?fuente=fixture:no-existe.json');
        const alert = page.locator('[data-panel="panel-side-source"] [role="alert"]');
        await alert.waitFor({ timeout: 30000 });
        const text = await alert.textContent();
        check(
          checks,
          text.includes('source_unavailable'),
          'el aviso lleva el código estable',
          text,
        );
        check(
          checks,
          text.includes('«fixture:no-existe.json»'),
          'el aviso nombra la selección que ya no existe',
          text,
        );
        await page.waitForSelector('[data-testid="events-table"]', { timeout: 30000 });
        check(
          checks,
          (await selectedValue(page, 'src-id')) === DEFAULT_SOURCE,
          'se usa la fuente por defecto, declarándolo',
        );
      },
    },
    {
      id: 'error-fuente-ilegible',
      label: 'Estado de error del motor: la fuente publicada no se puede cargar',
      reads: true,
      async run(page, base, checks) {
        await open(page, base, `/?fuente=${encodeURIComponent(BROKEN_SOURCE)}`);
        const alert = page.locator('[role="alert"][data-code], [role="alert"] [data-code]').first();
        await alert.waitFor({ timeout: 30000 });
        const code = await alert.getAttribute('data-code');
        check(
          checks,
          code !== null && code.length > 0,
          'el error publica su código estable',
          String(code),
        );
        check(
          checks,
          (await page.locator('[data-testid="events-table"]').count()) === 0,
          'un error de lectura no se presenta como tabla vacía',
        );
        const body = await page.locator('body').textContent();
        check(
          checks,
          body.includes(code ?? 'zzz'),
          'el código del contrato está visible',
          code ?? '',
        );
      },
    },
    {
      id: 'carga',
      label: 'Estado de carga mientras la lectura de la fuente está en vuelo',
      reads: true,
      async run(page, base, checks, record) {
        // Condición de red, no un doble: se **pausan** las peticiones de la API 6 s con el dominio
        // `Fetch` de CDP y luego se dejan seguir sin tocar la respuesta. Así el estado de carga dura
        // lo suficiente para capturarlo, y los datos que llegan después son los del servidor.
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Fetch.enable', {
          patterns: [{ urlPattern: '*/api/v1/*', requestStage: 'Request' }],
        });
        cdp.on('Fetch.requestPaused', (event) => {
          setTimeout(() => {
            void cdp
              .send('Fetch.continueRequest', { requestId: event.requestId })
              .catch(() => undefined);
          }, 6000);
        });
        try {
          await page.goto(`${base}/`, { waitUntil: 'commit', timeout: 60000 });
          await page.waitForSelector('text=Evaluando la fuente elegida…', { timeout: 45000 });
          check(checks, true, 'la vista declara que está evaluando la fuente');
          check(
            checks,
            (await page.locator('[data-testid="events-table"]').count()) === 0,
            'mientras carga no se pinta una tabla',
          );
          // La captura se toma con las lecturas todavía pausadas; después se comprueba que lo
          // capturado seguía siendo el estado de carga (no la vista ya resuelta).
          await page.screenshot({ path: record.screenshotPath, animations: 'disabled' });
          record.screenshot = record.screenshotPath;
          const stillLoading = await page.locator('text=Evaluando la fuente elegida…').count();
          check(
            checks,
            stillLoading === 1,
            'la captura conserva el estado de carga',
            `textos de carga visibles tras la captura: ${stillLoading}`,
          );
        } finally {
          await cdp.send('Fetch.disable').catch(() => undefined);
          await cdp.detach().catch(() => undefined);
        }
      },
    },
    {
      id: 'huella-obsoleta',
      label: 'Huella obsoleta: el servidor contesta `stale` y no se pinta el fotograma viejo',
      reads: false,
      // Para que el digest de la revisión cambie de verdad hay que guardar una revisión: es la
      // única forma de que el servidor tenga un digest distinto del que evaluó MONITOR.
      allowed: ['/api/v1/rules/', '/api/v1/revisions'],
      async run(page, base, checks) {
        await open(page, base, '/');
        await page.waitForSelector('[data-testid="replay-summary"]', { timeout: 30000 });
        const monitor = await monitorOf({ sourceId: DEFAULT_SOURCE });
        const before = monitor.key.ref.digest;

        await api.post('/rules/blk-demo-blocked/enabled', { enabled: false, expected_version: 4 });
        const saved = await api.post('/revisions', {
          expected_head: monitor.key.ref.ref,
          message: 'T06 · evidencia de huella obsoleta',
        });
        const revisions = await api.get('/revisions');
        const head = revisions.find((revision) => revision.is_head);
        check(
          checks,
          head !== undefined && head.digest !== before,
          'el digest vigente cambió',
          `${before} → ${head?.digest}`,
        );
        check(checks, saved.revision.id !== monitor.key.ref.ref, 'la revisión guardada es nueva');

        // El aviso de obsolescencia es **transitorio** desde T07: la vista relee la identidad,
        // rehace MONITOR contra la revisión nueva y vuelve a pedir el fotograma, así que el aviso
        // vive milisegundos. Un `MutationObserver` instalado antes de reproducir registra el
        // **primer** instante en que se pinta; muestrear el DOM lo perdería, y un muestreo perdido
        // no puede pasar por «sin aviso» (misma técnica que `trafico-detalle.mjs`).
        await page.evaluate(() => {
          const panel = document.querySelector('[data-panel="panel-events-replay"]');
          const state = { seen: false, tablesAtAlert: -1, text: '' };
          globalThis.__t06Stale = state;
          if (panel === null) return;
          new MutationObserver(() => {
            if (state.seen) return;
            const alerts = panel.querySelectorAll('[role="alert"]');
            if (alerts.length === 0) return;
            state.seen = true;
            state.tablesAtAlert = panel.querySelectorAll('table').length;
            state.text = (alerts[0].textContent ?? '').replace(/\s+/g, ' ').trim();
          }).observe(panel, { childList: true, subtree: true, characterData: true });
        });
        await page.click('[data-testid="rp-start"]');
        await page
          .waitForFunction(() => globalThis.__t06Stale?.seen === true, null, { timeout: 30000 })
          .catch(() => undefined);
        const atStale = await page.evaluate(() => globalThis.__t06Stale);
        check(
          checks,
          atStale?.seen === true && atStale.text.includes('stale'),
          'el servidor contesta `stale` y la vista lo declara',
          JSON.stringify(atStale),
        );
        check(
          checks,
          atStale?.tablesAtAlert === 0,
          'el aviso no convive con el fotograma del cálculo anterior',
          JSON.stringify(atStale),
        );
        // Y se retira: el panel sale del aviso y pinta el fotograma del cálculo vigente.
        await page
          .waitForFunction(
            () =>
              document.querySelectorAll('[data-panel="panel-events-replay"] [role="alert"]')
                .length === 0,
            null,
            { timeout: 20000 },
          )
          .catch(() => undefined);
        const recovered = await page.evaluate(() => {
          const panel = document.querySelector('[data-panel="panel-events-replay"]');
          return {
            alerts: panel?.querySelectorAll('[role="alert"]').length ?? -1,
            rows: panel?.querySelectorAll('tbody tr').length ?? 0,
          };
        });
        check(
          checks,
          recovered.alerts === 0 && recovered.rows > 0,
          'el panel sale del aviso y pinta el fotograma del cálculo vigente',
          JSON.stringify(recovered),
        );
        const summary = await page.locator('[data-testid="replay-summary"]').textContent();
        check(
          checks,
          /de [1-9][0-9]*\.[0-9] s/.test(summary ?? ''),
          'la duración es la del cálculo vigente, no 0.0 s',
          summary ?? '',
        );
      },
    },
  ];
}

// --- ejecución -------------------------------------------------------------------------------

async function main() {
  rmSync(evidence, { recursive: true, force: true });
  mkdirSync(evidence, { recursive: true });
  buildIfNeeded();
  prepareState(STATE_DIR);
  // Fuentes sembradas en el directorio de estado: el endpoint de subida rechaza por diseño un
  // fichero sin eventos y uno ilegible, así que se depositan como los dejaría un operador.
  const uploads = path.join(STATE_DIR, 'console', 'uploads');
  mkdirSync(uploads, { recursive: true });
  writeFileSync(
    path.join(uploads, '0123456789abcdef.json'),
    JSON.stringify({ synthetic: true, events: [] }),
  );
  writeFileSync(
    path.join(uploads, 'abcdefabcdef0123.json'),
    JSON.stringify({ events: [{ bogus: 1 }] }),
  );

  const port = await freePort();
  const api = startApi({ port, stateDir: STATE_DIR });
  const base = `http://127.0.0.1:${port}`;
  let browser = null;
  try {
    await waitReady(port, api, STATE_DIR);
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
        // Un escenario puede capturar su propio estado (el de carga solo existe mientras la
        // lectura está en vuelo); el arnés respeta esa captura y no fotografía después.
        screenshotPath: path.join(evidence, `${scenario.id}.png`),
      };
      const pageErrors = [];
      page.on('request', (request) => {
        record.requests.push({
          method: request.method(),
          url: request.url(),
          postData: request.postData() ?? '',
        });
      });
      page.on('pageerror', (error) => pageErrors.push(String(error)));
      try {
        await scenario.run(page, base, record.checks, record);
        if (record.screenshot === undefined) {
          await page.screenshot({ path: record.screenshotPath, animations: 'disabled' });
          record.screenshot = record.screenshotPath;
        }

        // Cero mutaciones no deseadas: `POST /traffic/monitor` es una lectura por contrato y cada
        // escenario declara las escrituras que necesita.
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
    await stopApi(api, port).catch((error) => problems.push(String(error)));
    rmSync(STATE_DIR, { recursive: true, force: true });
  }

  const report = {
    ticket: 'T06',
    slice: 2,
    generated_at_utc: new Date().toISOString(),
    harness: 'frontend/e2e/traffic.mjs',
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
    columns: facts?.columns ?? null,
    scenario_rows: facts?.scenario_rows ?? null,
    categories: facts?.categories ?? null,
    detail_labels: facts?.detail_labels ?? null,
    detail_titles: facts?.detail_titles ?? null,
    detail_table_headers: facts?.detail_table_headers ?? null,
    problems,
  };
  writeFileSync(path.join(evidence, 'traffic-report.json'), `${JSON.stringify(report, null, 2)}\n`);

  const lines = [
    '# T06 · slice 2 — evidencia en navegador real de Tráfico',
    '',
    `Generado: ${report.generated_at_utc} · arnés \`${report.harness}\` · Chromium (headless) ${VIEWPORT.width}×${VIEWPORT.height}`,
    '',
    '| Escenario | Comprobaciones | Fallos | Captura |',
    '|---|---|---|---|',
    ...results.map(
      (record) =>
        `| ${record.id} | ${record.checks.filter((check) => check.ok).length}/${record.checks.length} | ${record.problems.length} | \`${path.basename(record.screenshot ?? '—')}\` |`,
    ),
    '',
    problems.length === 0
      ? 'Sin problemas: cada fila, cabecera, contador y estado esperado se pintó, ningún escenario emitió una mutación no declarada y ningún estado se sustituyó por un cero.'
      : `## Problemas (${problems.length})\n\n${problems.map((problem) => `- ${problem}`).join('\n')}`,
    '',
  ];
  writeFileSync(path.join(evidence, 'traffic-report.md'), lines.join('\n'));

  log(
    `${results.length} escenarios · ${results.reduce((total, record) => total + record.checks.length, 0)} comprobaciones · ${problems.length} problema(s)`,
  );
  if (problems.length > 0) {
    for (const problem of problems.slice(0, 25)) log(`  - ${problem}`);
    process.exitCode = 1;
  }
}

await main();
