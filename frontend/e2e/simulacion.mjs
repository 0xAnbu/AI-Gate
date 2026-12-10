#!/usr/bin/env node
/**
 * Evidencia en navegador real de la simulación y la previsualización del plan (`browser` de T09).
 *
 *   node e2e/simulacion.mjs [--evidence-dir DIR] [--only id,id] [--negative <control>]
 *
 * Qué hace, con código de salida real:
 *  1. arranca el stack **real** (`python -m aigate.api` sirviendo `frontend/dist`) sobre una copia
 *     del almacén demo —sin dobles de la API— y habla con él por el contrato (`/api/v1`), que es la
 *     única fuente de verdad de lo que se compara;
 *  2. recorre los escenarios de F20–F22 en Chromium y compara lo que la vista **pinta** con lo que
 *     `POST /simulation` **devuelve**: impacto (totales, cambios y sin cambios), huellas (fuente,
 *     revisión base, borrador y modelo), limitaciones, explicación, plan con sus no traducibles y
 *     el estado del modelo;
 *  3. comprueba que cambiar la fuente, la revisión base o el modelo marca el resultado como
 *     OBSOLETO, que el resultado viejo sigue a la vista con su instante, y que solo un refresco
 *     explícito del operador lo sustituye;
 *  4. falla si falta una sección, un rótulo o un valor, si un número no es el del servidor, si la
 *     vista ofrece un valor que el servidor no publicó, si un escenario emite una mutación no
 *     declarada o si una lectura toca el borrador;
 *  5. guarda una captura por escenario en `<evidencia>/<escenario>.png` y escribe
 *     `simulacion-report.json` / `simulacion-report.md`;
 *  6. con `--negative` ejecuta un control negativo que **tiene** que salir con 1, para demostrar que
 *     los asertos no son decorativos: `impacto` (da por bueno un total calculado en cliente) u
 *     `obsolescencia` (da por vigente un resultado que ya no describe el estado actual).
 */

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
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

const DEFAULT_EVIDENCE = '/home/kali/Development/.aigate-evidence/T09/browser';
const STATE_DIR = '/tmp/aigate-t09-simulacion';
const VIEWPORT = { width: 1440, height: 900 };
/** Techo de peticiones por escenario: un bucle de lecturas es un defecto, no tráfico normal. */
const REQUESTS_PER_SCENARIO = 160;
/** Escrituras que el contrato declara como cálculo: SIMULATE, validación y MONITOR no tocan el almacén. */
const READ_POSTS = new Set([
  '/api/v1/simulation',
  '/api/v1/rules/validate',
  '/api/v1/traffic/monitor',
]);
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** Fuente del escenario: el fixture del laboratorio demo. */
const SOURCE = 'fixture:events-lab-e7.json';
/** Segunda fuente, para que el cambio de fuente cambie de verdad la huella. */
const OTHER_SOURCE = 'fixture:events-port.json';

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
const facts = {};

function check(list, ok, message, detail) {
  list.push({ check: message, ok, detail: detail ?? null });
  if (!ok)
    problems.push(detail === undefined || detail === null ? message : `${message}: ${detail}`);
}

const squash = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();

async function settle(page) {
  await page.evaluate(() => document.fonts.ready.then(() => document.fonts.status));
  await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 45000 });
  await page.waitForTimeout(120);
}

/** Cliente del contrato: la verdad contra la que se compara lo que pinta la vista. */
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
      throw new Error(`POST ${p} respondió ${response.status}: ${JSON.stringify(payload)}`);
    }
    return payload;
  }

  return {
    session,
    get,
    post,
    draft: () => get('/rules/draft'),
    sources: () => get('/sources'),
    simulate: (sourceId, useModel = false) =>
      post('/simulation', {
        source_id: sourceId,
        base: 'head',
        manifest_agent: true,
        use_model: useModel,
      }),
  };
}

// --- lectura de la vista ----------------------------------------------------------------------

/** Filas término → valor de una lista `dl` de la vista (el selector apunta a las filas). */
async function kvRows(page, selector) {
  return page.$$eval(selector, (rows) =>
    Object.fromEntries(
      rows.map((row) => [
        row.querySelector('dt')?.textContent?.trim() ?? '',
        row.querySelector('dd')?.textContent?.trim() ?? '',
      ]),
    ),
  );
}

const summaryRows = (page) => kvRows(page, '[data-testid="sim-summary"] > div');
const impactRows = (page) => kvRows(page, '[data-panel="panel-sim-impact"] dl > div');

async function staleText(page) {
  const banner = page.locator('[data-testid="sim-stale"]');
  if ((await banner.count()) === 0) return null;
  return squash(await banner.innerText());
}

async function excludedRows(page) {
  return page.$$eval(
    '[data-panel="panel-side-plan"] table[aria-label="Excluidas y motivos"] tbody tr',
    (rows) => rows.map((row) => row.innerText.replace(/\s+/g, ' ').trim()),
  );
}

async function installableRows(page) {
  return page.$$eval(
    '[data-panel="panel-side-plan"] table[aria-label="Instalables (orden previsto)"] tbody tr',
    (rows) => rows.map((row) => row.innerText.replace(/\s+/g, ' ').trim()),
  );
}

/**
 * Elige un valor en un selector simple de la consola.
 *
 * El control es un combobox de solo selección: abre su lista al pulsarlo y cada opción publica
 * `data-value` y un `data-testid` derivado del campo (`<testId>-option-<valor>`). El clic espera a
 * que la opción exista, así que sirve también de espera de los valores que llegan de la API.
 */
async function pickOption(page, testId, value) {
  await page.getByTestId(testId).click();
  await page.getByTestId(`${testId}-option-${value}`).click();
}

/** Abre la pestaña de simulación con una fuente elegida, sin simular. */
async function openSimulation(page, base, sourceId = SOURCE) {
  await page.goto(`${base}/reglas?tab=simulacion`);
  await page.locator('[data-tour-id="simulation-panel"]').waitFor({ state: 'visible' });
  await settle(page);
  // `pickOption` espera a que el motor publique la fuente: su opción no existe antes de desplegar.
  if (sourceId !== null) await pickOption(page, 'sim-source', sourceId);
}

/** Pulsa «Simular borrador» y espera al resultado. */
async function simulate(page) {
  await page.getByTestId('sim-run').click();
  await page.locator('[data-testid="sim-summary"]').waitFor({ state: 'visible', timeout: 30000 });
  await settle(page);
}

/** Comprueba que la vista pinta exactamente el impacto y las huellas del motor. */
async function checkParity(page, checks, engine, label) {
  const summary = await summaryRows(page);
  check(
    checks,
    summary['Fuente (huella)'] === String(engine.key.source),
    `${label}: la huella de la fuente es la del cálculo`,
    `${summary['Fuente (huella)']} ≠ ${engine.key.source}`,
  );
  check(
    checks,
    (summary['Base'] ?? '').includes(engine.key.base.ref),
    `${label}: la revisión base es la del cálculo`,
    summary['Base'],
  );
  check(
    checks,
    summary['Borrador'] === `v${engine.key.candidate.version}`,
    `${label}: la versión del borrador es la del cálculo`,
    summary['Borrador'],
  );
  check(
    checks,
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(summary['Simulado'] ?? ''),
    `${label}: el instante del cálculo está declarado`,
    summary['Simulado'],
  );
  const impact = await impactRows(page);
  check(
    checks,
    impact['Eventos']?.startsWith(String(engine.impact.totals.events)),
    `${label}: los eventos son los del motor`,
    `${impact['Eventos']} ≠ ${engine.impact.totals.events}`,
  );
  check(
    checks,
    impact['Cambian de decisión'] === String(engine.impact.totals.action_changed),
    `${label}: los cambios de decisión son los del motor`,
    impact['Cambian de decisión'],
  );
  check(
    checks,
    impact['Cambian de explicación'] === String(engine.impact.totals.explanation_changed),
    `${label}: los cambios de explicación son los del motor`,
    impact['Cambian de explicación'],
  );
  check(
    checks,
    impact['Sin cambios'] === String(engine.impact.totals.unchanged),
    `${label}: los sin cambios son los del motor`,
    impact['Sin cambios'],
  );
  const body = squash(await page.locator('[data-panel="panel-sim-impact"]').innerText());
  for (const limitation of engine.impact.limitations) {
    check(
      checks,
      body.includes(squash(limitation)),
      `${label}: la limitación del motor se pinta entera`,
      limitation,
    );
  }
  return { summary, impact };
}

// --- escenarios -------------------------------------------------------------------------------

function scenarios(api) {
  return [
    {
      id: 'simula',
      label: 'Simular el borrador: impacto, huellas y limitaciones del motor',
      allowed: [],
      async run(page, base, checks) {
        const engine = await api.simulate(SOURCE);
        await openSimulation(page, base);
        await simulate(page, base);
        const { summary, impact } = await checkParity(page, checks, engine, 'simula');

        check(checks, impact['Eventos'] !== '', 'el impacto publica los eventos evaluados');
        check(checks, summary['Modelo ML'] !== undefined, 'la huella del modelo está declarada');
        // La explicación del plan también es la del motor.
        const planBody = squash(await page.locator('[data-panel="panel-side-plan"]').innerText());
        check(
          checks,
          planBody.includes(squash(engine.plan.summary.meaning)),
          'la explicación del plan es la del motor',
          engine.plan.summary.meaning,
        );
        facts.simula = { at: engine.at, totals: engine.impact.totals, key: engine.key };
      },
    },
    {
      id: 'impacto-limitaciones',
      label: 'El impacto se lee con sus ejemplos y sus limitaciones',
      allowed: [],
      async run(page, base, checks) {
        const engine = await api.simulate(SOURCE);
        await openSimulation(page, base);
        await simulate(page, base);

        check(
          checks,
          await page.locator('[data-panel="panel-sim-impact"]').isVisible(),
          'el panel de impacto existe con un resultado delante',
        );
        const rows = await impactRows(page);
        check(
          checks,
          Object.keys(rows).length >= 4,
          'el impacto publica sus cuatro totales',
          JSON.stringify(Object.keys(rows)),
        );
        const body = squash(await page.locator('[data-panel="panel-sim-impact"]').innerText());
        check(
          checks,
          engine.impact.limitations.length > 0 &&
            body.includes(squash(engine.impact.limitations[0])),
          'la primera limitación del motor está a la vista',
        );
        // Las transiciones y las reglas responsables, cuando el motor las publica, salen tal cual.
        const transitions = Object.entries(engine.impact.transitions);
        for (const [key, amount] of transitions) {
          check(checks, body.includes(`${key}: ${amount}`), 'la transición es la del motor', key);
        }
        facts.impacto = { limitations: engine.impact.limitations.length, rows };
      },
    },
    {
      id: 'sin-modelo',
      label:
        'Estado del modelo: ausente declarado y, al declararlo, resultado obsoleto y refresco explícito',
      allowed: [],
      async run(page, base, checks) {
        const engine = await api.simulate(SOURCE);
        await openSimulation(page, base);
        await simulate(page, base);

        const summary = await summaryRows(page);
        check(
          checks,
          engine.key.model === null,
          'el motor no publica modelo: la simulación no lo consultó',
          String(engine.key.model),
        );
        check(
          checks,
          summary['Modelo ML'] === 'desactivado',
          'la vista declara el modelo ausente en vez de un cero',
          summary['Modelo ML'],
        );
        check(
          checks,
          (await page.locator('[data-testid="sim-model-absent"]').count()) === 1,
          'el aviso de modelo ausente está a la vista',
        );
        const impactBody = squash(
          await page.locator('[data-panel="panel-sim-impact"]').innerText(),
        );
        check(
          checks,
          !/\bml[_ ]score\b/i.test(impactBody),
          'sin modelo no se publica ningún score que interpretar',
        );

        // Declarar el modelo cambia la identidad del cálculo: el resultado deja de ser vigente.
        await page.getByTestId('sim-model').click();
        await page
          .locator('[data-testid="sim-stale"]')
          .waitFor({ state: 'visible', timeout: 20000 });
        const stale = await staleText(page);
        check(
          checks,
          (stale ?? '').includes('la configuración ML'),
          'declarar el modelo marca el resultado como obsoleto',
          stale,
        );
        check(
          checks,
          (stale ?? '').includes('No se recalcula solo'),
          'la vista dice que no se ha recalculado sola',
          stale,
        );

        // El refresco es explícito y la vista dice que fue eso.
        await page.getByTestId('sim-refresh').click();
        await page
          .locator('[data-testid="sim-stale"]')
          .waitFor({ state: 'detached', timeout: 30000 })
          .catch(() => undefined);
        await settle(page);
        const refreshed = await summaryRows(page);
        const origin = squash(await page.locator('[data-testid="sim-origin"]').innerText());
        check(
          checks,
          origin.includes('Refresco explícito («Recalcular»)'),
          'la vista publica que el resultado viene de un refresco explícito',
          origin,
        );
        check(
          checks,
          (refreshed['Modelo ML'] ?? '').includes('models'),
          'con el modelo declarado la huella publica su ruta',
          refreshed['Modelo ML'],
        );
        check(
          checks,
          (await staleText(page)) === null,
          'tras el refresco el resultado vuelve a ser vigente',
        );
        facts.modelo = {
          declared: refreshed['Modelo ML'],
          cause: refreshed['Origen del resultado'],
        };
      },
    },
    {
      id: 'sin-reglas-traducibles',
      label: 'Sin reglas instalables se dice con esas palabras',
      allowed: [],
      async run(page, base, checks) {
        const engine = await api.simulate(SOURCE);
        await openSimulation(page, base);
        await simulate(page);

        const plan = squash(await page.locator('[data-panel="panel-side-plan"]').innerText());
        check(
          checks,
          engine.plan.install_order.length === 0,
          'el motor no publica ninguna regla instalable para este borrador',
          JSON.stringify(engine.plan.install_order),
        );
        check(
          checks,
          plan.includes('Ninguna regla instalable'),
          'la vista lo dice con la frase del baseline',
          plan.slice(0, 160),
        );
        check(
          checks,
          (await installableRows(page)).length === 0,
          'no se pinta ninguna fila de instalables que el motor no publicó',
        );
        facts.sinTraducibles = { install_order: engine.plan.install_order };
      },
    },
    {
      id: 'plan-no-traducibles',
      label: 'El plan se previsualiza con las no traducibles y su motivo',
      allowed: [],
      async run(page, base, checks) {
        const engine = await api.simulate(SOURCE);
        await openSimulation(page, base);
        await simulate(page, base);

        const rows = await excludedRows(page);
        const expected = engine.plan.rules.filter((rule) => rule.status !== 'translatable');
        check(
          checks,
          expected.length > 0,
          'el motor publica reglas no traducibles para este borrador',
          String(expected.length),
        );
        for (const rule of expected) {
          check(
            checks,
            rows.some((row) => row.startsWith(rule.rule_id)),
            `la no traducible ${rule.rule_id} sale en la tabla con su estado`,
            rows.join(' | '),
          );
          for (const limitation of rule.limitations) {
            check(
              checks,
              rows.some((row) => row.includes(squash(limitation))),
              `el motivo de ${rule.rule_id} es el que publica el motor`,
              limitation,
            );
          }
        }
        for (const rule of engine.plan.excluded) {
          check(
            checks,
            rows.some((row) => row.startsWith(rule.rule_id) && row.includes(rule.reason)),
            `la excluida ${rule.rule_id} sale con su motivo`,
            rule.reason,
          );
        }
        // La tabla de traducibilidad está publicada y es la del motor.
        const expander = page.locator('[data-tour-id="sim-plan-table"]');
        check(checks, (await expander.count()) === 1, 'la tabla de traducibilidad está anclada');
        await expander.locator('summary').click();
        const table = page.locator('[data-testid="plan-table"] table');
        check(
          checks,
          (await table.locator('tbody tr').count()) === engine.plan.selector_table.length,
          'la tabla selector → decisión → mecanismo → limitación tiene las filas del motor',
          `${await table.locator('tbody tr').count()} ≠ ${engine.plan.selector_table.length}`,
        );
        facts.plan = {
          excluded_rules: engine.plan.rules.map((rule) => [rule.rule_id, rule.status]),
          rows: rows.length,
        };
      },
    },
    {
      id: 'obsoleto-fuente',
      label:
        'Cambiar la fuente invalida el resultado: se marca obsoleto, no se presenta como actual',
      allowed: [],
      async run(page, base, checks) {
        const engine = await api.simulate(SOURCE);
        await openSimulation(page, base);
        await simulate(page, base);
        check(
          checks,
          (await staleText(page)) === null,
          'tras simular no hay aviso de obsolescencia',
        );
        // Instante del resultado que el operador tiene delante, antes de invalidarlo.
        const before = await summaryRows(page);
        check(
          checks,
          before['Fuente (huella)'] === String(engine.key.source),
          'la simulación de la vista es la misma fuente que la del motor',
          before['Fuente (huella)'],
        );

        await pickOption(page, 'sim-source', OTHER_SOURCE);
        await page
          .locator('[data-testid="sim-stale"]')
          .waitFor({ state: 'visible', timeout: 30000 });
        await settle(page);
        const stale = await staleText(page);
        check(
          checks,
          (stale ?? '').includes('la fuente de datos'),
          'el aviso nombra la fuente como causa',
          stale,
        );
        check(
          checks,
          (stale ?? '').includes('Resultado OBSOLETO'),
          'el aviso dice que el resultado es obsoleto',
          stale,
        );
        const summary = await summaryRows(page);
        check(
          checks,
          summary['Fuente (huella)'] === before['Fuente (huella)'] &&
            summary['Simulado'] === before['Simulado'],
          'el resultado viejo sigue a la vista con su huella y su instante',
          JSON.stringify(summary),
        );
        check(
          checks,
          (await page.locator('[data-testid="sim-refresh"]').count()) === 1,
          'se ofrece el refresco explícito',
        );
        facts.obsoletoFuente = { stale };
      },
    },
    {
      id: 'obsoleto-revision',
      label: 'Cambiar la revisión base (política) invalida el resultado',
      allowed: [],
      async run(page, base, checks) {
        const engine = await api.simulate(SOURCE);
        await openSimulation(page, base);
        await simulate(page, base);
        check(
          checks,
          (await staleText(page)) === null,
          'tras simular no hay aviso de obsolescencia',
        );

        await pickOption(page, 'sim-base', 'r0001');
        await page
          .locator('[data-testid="sim-stale"]')
          .waitFor({ state: 'visible', timeout: 30000 });
        await settle(page);
        const stale = await staleText(page);
        check(
          checks,
          (stale ?? '').includes('la revisión base'),
          'el aviso nombra la revisión base como causa',
          stale,
        );
        const summary = await summaryRows(page);
        check(
          checks,
          (summary['Base'] ?? '').includes(engine.key.base.ref),
          'la huella de la base sigue siendo la del cálculo viejo',
          summary['Base'],
        );
        check(
          checks,
          (await page.locator('[data-testid="sim-origin"]').innerText()).includes(
            'Acción del operador («Simular borrador»)',
          ),
          'la vista dice que el resultado vino de la acción del operador',
        );
        facts.obsoletoRevision = { stale };
      },
    },
    {
      id: 'base-vacia',
      label: 'La revisión vacía da un resultado vigente; un cambio real sí lo invalida',
      allowed: [],
      async run(page, base, checks) {
        await openSimulation(page, base);
        await pickOption(page, 'sim-base', 'empty');
        await simulate(page);
        const engine = await api.post('/simulation', {
          source_id: SOURCE,
          base: 'empty',
          manifest_agent: true,
        });
        check(
          checks,
          engine.key.base.ref === 'empty' && engine.key.base.digest === null,
          'el motor publica la base vacía sin huella',
          JSON.stringify(engine.key.base),
        );
        check(
          checks,
          (await staleText(page)) === null,
          'un resultado sobre la revisión vacía es vigente, no obsoleto',
          await staleText(page),
        );
        check(
          checks,
          (await page.locator('[data-testid="sim-refresh"]').count()) === 0,
          'no se ofrece recalcular un resultado vigente',
        );
        const summary = await summaryRows(page);
        check(
          checks,
          (summary['Base'] ?? '').includes('empty'),
          'la huella de la base vacía se publica',
          summary['Base'],
        );

        // Un cambio real sigue invalidando: la ausencia de huella no vuelve insensible la vista.
        await pickOption(page, 'sim-source', OTHER_SOURCE);
        await page
          .locator('[data-testid="sim-stale"]')
          .waitFor({ state: 'visible', timeout: 30000 });
        const stale = await staleText(page);
        check(
          checks,
          (stale ?? '').includes('la fuente de datos'),
          'un cambio real marca el resultado como obsoleto también con la base vacía',
          stale,
        );
        facts.baseVacia = { key: engine.key.base, stale };
      },
    },
    {
      id: 'sin-mutaciones',
      label: 'Las lecturas de la simulación no mutan el almacén',
      allowed: [],
      async run(page, base, checks, record) {
        const before = await api.draft();
        await openSimulation(page, base);
        await simulate(page, base);
        const after = await api.draft();

        const mutating = record.requests.filter(
          (request) =>
            MUTATING.has(request.method) && !READ_POSTS.has(new URL(request.url).pathname),
        );
        check(
          checks,
          mutating.length === 0,
          'el escenario no emite ninguna mutación',
          mutating
            .map((request) => `${request.method} ${new URL(request.url).pathname}`)
            .join(', '),
        );
        check(
          checks,
          record.requests.some((request) => request.url.endsWith('/api/v1/simulation')),
          'SIMULATE viaja por el contrato',
        );
        check(
          checks,
          after.version === before.version,
          'el borrador no cambia de versión al simular',
          `${before.version}→${after.version}`,
        );
        check(
          checks,
          after.head === before.head,
          'el HEAD guardado no se mueve',
          `${before.head}→${after.head}`,
        );
        check(
          checks,
          JSON.stringify(after.rules) === JSON.stringify(before.rules),
          'las reglas del borrador son las mismas antes y después',
        );
        facts.sinMutaciones = { version: after.version, head: after.head };
      },
    },
  ];
}

// --- controles negativos ----------------------------------------------------------------------

/**
 * Los dos controles negativos mezclan una comprobación **falsa** en un escenario real: el arnés
 * tiene que salir con 1. Con `impacto` se da por bueno un total calculado en el cliente; con
 * `obsolescencia` se da por vigente un resultado que ya no describe el estado actual.
 */
const NEGATIVES = {
  impacto: (list) => {
    const scenario = list.find((item) => item.id === 'simula');
    const original = scenario.run;
    scenario.run = async (page, base, checks) => {
      await original(page, base, checks);
      const impact = await impactRows(page);
      const shown = Number.parseInt(impact['Sin cambios'] ?? '0', 10);
      check(checks, shown + 1 === shown, 'total de impacto calculado en cliente', `${shown}`);
    };
    return list;
  },
  obsolescencia: (list) => {
    const scenario = list.find((item) => item.id === 'obsoleto-fuente');
    const original = scenario.run;
    scenario.run = async (page, base, checks) => {
      await original(page, base, checks);
      check(
        checks,
        (await staleText(page)) === null,
        'resultado obsoleto dado por vigente (falso)',
      );
    };
    return list;
  },
};

// --- ejecución -------------------------------------------------------------------------------

async function main() {
  rmSync(evidence, { recursive: true, force: true });
  mkdirSync(evidence, { recursive: true });
  buildIfNeeded();
  prepareState(STATE_DIR);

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

    const api = apiClient(base);
    await api.session();
    const sources = await api.sources();
    check([], sources.length > 1, 'el almacén demo publica más de una fuente');

    let list = scenarios(api);
    if (negative !== null) {
      if (NEGATIVES[negative] === undefined)
        throw new Error(`control negativo desconocido: ${negative}`);
      log(`control negativo: ${negative} (tiene que salir con 1)`);
      list = NEGATIVES[negative](list);
    }
    if (only !== null) {
      const wanted = new Set(only.split(','));
      list = list.filter((scenario) => wanted.has(scenario.id));
    }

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
        await scenario.run(page, base, record.checks, record, api);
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
            'mutación no declarada por el escenario',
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
        check(record.checks, record.requests.length > 0, 'el escenario habló con el servidor');
      } catch (error) {
        record.checks.push({ check: 'el escenario se ejecutó', ok: false, detail: String(error) });
        problems.push(`${scenario.id}: ${String(error)}`);
      } finally {
        await context.close();
      }
      record.problems = record.checks.filter((item) => !item.ok).map((item) => item.check);
      results.push(record);
    }
  } finally {
    if (browser !== null) await browser.close().catch(() => undefined);
    await stopApi(child, port).catch((error) => problems.push(String(error)));
    rmSync(STATE_DIR, { recursive: true, force: true });
  }

  const report = {
    ticket: 'T09',
    generated_at_utc: new Date().toISOString(),
    harness: 'frontend/e2e/simulacion.mjs',
    negative_control: negative,
    browser: { name: 'chromium', headless: true },
    viewport: VIEWPORT,
    sources: [SOURCE, OTHER_SOURCE],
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
    ...facts,
    problems,
  };
  writeFileSync(
    path.join(evidence, 'simulacion-report.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );

  const lines = [
    '# T09 — evidencia en navegador real: simulación y previsualización del plan',
    '',
    `Generado: ${report.generated_at_utc} · arnés \`${report.harness}\` · Chromium (headless) ${VIEWPORT.width}×${VIEWPORT.height}`,
    `Control negativo: ${negative ?? 'ninguno'}`,
    '',
    '| Escenario | Comprobaciones | Fallos | Captura |',
    '|---|---|---|---|',
    ...results.map(
      (record) =>
        `| ${record.id} | ${record.checks.filter((item) => item.ok).length}/${record.checks.length} | ${record.problems.length} | \`${path.basename(record.screenshot ?? '—')}\` |`,
    ),
    '',
    problems.length === 0
      ? 'Sin problemas: cada cifra del impacto, cada huella y cada fila del plan son las que devuelve `POST /simulation`; el modelo ausente se declara en vez de rellenarse con ceros; cambiar la fuente, la revisión base o el modelo marca el resultado como obsoleto y el resultado viejo sigue a la vista con su instante hasta que el operador refresca; y ninguna lectura muta el almacén.'
      : `## Problemas (${problems.length})\n\n${problems.map((problem) => `- ${problem}`).join('\n')}`,
    '',
  ];
  writeFileSync(path.join(evidence, 'simulacion-report.md'), lines.join('\n'));

  log(
    `${results.length} escenarios · ${results.reduce((total, record) => total + record.checks.length, 0)} comprobaciones · ${problems.length} problema(s)`,
  );
  if (problems.length > 0) {
    for (const problem of problems.slice(0, 25)) log(`  - ${problem}`);
    process.exitCode = 1;
  }
}

await main();
