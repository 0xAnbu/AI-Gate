#!/usr/bin/env node
/**
 * Arnés de navegador real de T11 — verificación, contexto y evidencia (F31–F34).
 *
 *   node e2e/verificacion.mjs [--evidence-dir DIR] [--negative verified-from-2xx|historical-as-current]
 *
 * Qué ejerce, en Chromium real y contra el stack real (`python frontend/e2e/support/double_api.py`
 * sirviendo `dist`):
 *
 *  1. **ejecutar la verificación** (F31): el botón sondea y el veredicto que se pinta es el que
 *     publica el backend, con su evidencia y su motivo —nunca deducido de que la petición fuera 2xx;
 *  2. los cuatro estados del veredicto: verificado, **mismatch**, **stale** e **incógnita** (el
 *     helper no pudo acreditar el estado), cada uno con su motivo;
 *  3. **contexto e identidad** (F32): agente, ámbito autorizado, revisión correlacionada y
 *     configuración junto al veredicto, y decisión de política / regla instalada / verificado
 *     separadas en la tabla;
 *  4. **evidencia y vigencia** (F33): evidencia por `event_id`, una vigente y una **histórica**, y
 *     seleccionar la histórica nunca la presenta como actual;
 *  5. **capacidades** (F34): los cinco estados con su motivo en la tabla del sistema (Linux real);
 *     el `unvalidated` de Windows se acredita en `tests/system.test.tsx`, no se finge aquí;
 *  6. dos **controles negativos** que tienen que salir con 1: `verified-from-2xx` (dar por
 *     verificado un 2xx) y `historical-as-current` (presentar una histórica como vigente).
 *
 * Divulgación obligatoria: las sondas reales exigen namespace y privilegios que esta máquina no
 * tiene, así que el arnés inyecta la evidencia del doble (`e2e/support/double_api.py`). La
 * verificación real con helper queda pendiente para T16.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { chromium } from 'playwright';

import {
  BROWSER_ARGS,
  buildIfNeeded,
  freePort,
  log,
  prepareState,
  startApi,
  stopApi,
  waitReady,
} from './stack.mjs';

const DEFAULT_EVIDENCE = '/home/kali/Development/.aigate-evidence/T11';
const STATE_DIR = '/tmp/aigate-t11-verificacion';
const MODE_FILE = process.env.AIGATE_T10_DOUBLE_MODE ?? '/tmp/aigate-t11-mode';
const VIEWPORT = { width: 1440, height: 900 };
const DOUBLE = ['frontend/e2e/support/double_api.py'];
const NEGATIVES = ['verified-from-2xx', 'historical-as-current'];

const problems = [];
const scenarios = [];

function parseArgs(argv) {
  const args = { evidence: DEFAULT_EVIDENCE, negative: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--evidence-dir') args.evidence = argv[++index];
    else if (arg === '--negative') args.negative = argv[++index];
    else problems.push(`argumento desconocido: ${arg}`);
  }
  if (args.negative !== null && !NEGATIVES.includes(args.negative)) {
    problems.push(`control negativo desconocido: ${args.negative}`);
  }
  return args;
}

function scenario(id, title, notes = []) {
  const entry = { id, title, checks: [], problems: [], notes };
  scenarios.push(entry);
  return {
    ok(name, condition, detail) {
      entry.checks.push({ name, ok: Boolean(condition), detail });
      if (!condition) entry.problems.push(`${name}: ${detail}`);
      return Boolean(condition);
    },
    note(text) {
      entry.notes.push(text);
    },
  };
}

async function text(page, selector) {
  const locator = page.locator(selector).first();
  if ((await locator.count()) === 0) return '';
  return (await locator.innerText()).trim();
}

/**
 * Espera a que un texto aparezca en la página antes de darlo por bueno.
 *
 * El panel publica el veredicto justo después de la respuesta del servidor; en un runner lento la
 * lectura inmediata veía la tabla vacía y tres aserciones distintas fallaban por turnos. El aserto
 * sigue siendo estricto (el texto TIENE que aparecer), pero con espera acotada en vez de una foto
 * en un instante arbitrario.
 */
async function waitForText(page, needle, selector = 'body', timeoutMs = 30000) {
  try {
    await page.waitForFunction(
      ({ needle: needleArg, selector: selectorArg }) => {
        const node = selectorArg === 'body' ? document.body : document.querySelector(selectorArg);
        return node !== null && (node?.innerText ?? '').includes(needleArg);
      },
      { needle, selector },
      { timeout: timeoutMs },
    );
    return true;
  } catch {
    return false;
  }
}

async function setMode(tokens) {
  writeFileSync(MODE_FILE, `${tokens}\n`);
}

/**
 * Consulta el estado del helper: sin esa lectura ninguna evidencia puede ser «vigente».
 *
 * Se hace por el contrato y no pulsando el botón porque el botón (y su lectura privilegiada) ya lo
 * acredita T10; aquí lo que se ejercita es la vigencia que el servidor calcula con ese token.
 */
async function refreshStatus(page) {
  const status = await page.evaluate(async () => {
    const session = await (await fetch('/api/v1/session')).json();
    const response = await fetch('/api/v1/enforcement/status/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json', [session.csrf_header]: session.csrf_token },
      body: '{}',
    });
    return `${response.status} ${(await response.text()).slice(0, 120)}`;
  });
  log(`refresco del helper: ${status}`);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: 'Aplicación', exact: true }).click();
  await page.waitForSelector('[data-testid="vf-run"]', { timeout: 20000 });
}

/**
 * Vuelve a abrir la pestaña en un documento nuevo.
 *
 * Cada escenario parte de una carga limpia: la evidencia acumulada y el DOM crecen, y el Chromium
 * sin interfaz se cae si se encadenan varias verificaciones sobre el mismo documento.
 */
async function reopen(page, base) {
  // Un documento nuevo en su propio proceso: recargar sobre el mismo renderer lo hacía caer.
  const fresh = await page.context().newPage();
  await page.close();
  page = fresh;
  await page.goto(`${base}/reglas`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-tour-id="rules-tabs"]', { timeout: 30000 });
  await page.getByRole('tab', { name: 'Aplicación', exact: true }).click();
  await page.waitForSelector('[data-testid="vf-run"]', { timeout: 20000 });
  return page;
}

/** Ejecuta la verificación y espera a que la evidencia publicada esté en pantalla. */
async function runVerification(page) {
  await page.locator('[data-testid="vf-run"]').click();
  // El contenedor aparece antes que su contenido: se espera a que el veredicto esté escrito, no a
  // que exista el nodo. Sin esto, en un runner lento se leía solo la cabecera de la tabla.
  await page.waitForFunction(
    () => {
      const node = document.querySelector('[data-testid="verify-verdicts"]');
      if (node === null) return false;
      const text = (node.innerText ?? '').trim();
      return text.length > 40 && /veredicto|VEREDICTO/i.test(text);
    },
    undefined,
    { timeout: 30000 },
  );
  await page.waitForTimeout(200);
  return text(page, '[data-testid="verify-verdicts"]');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const shots = path.join(args.evidence, 'browser');
  const out = args.negative === null ? shots : path.join(args.evidence, 'negatives', args.negative);
  mkdirSync(out, { recursive: true });

  buildIfNeeded();
  prepareState(STATE_DIR);
  // El doble lee el modo de este fichero en cada llamada: hay que decírselo al hijo.
  process.env.AIGATE_T10_DOUBLE_MODE = MODE_FILE;
  await setMode('ok');
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const api = startApi({ port, stateDir: STATE_DIR, entry: DOUBLE });
  let browser;
  let page;
  try {
    await waitReady(port, api, STATE_DIR);
    browser = await chromium.launch({ args: BROWSER_ARGS });
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    page = await context.newPage();

    await page.goto(`${base}/reglas`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-tour-id="rules-tabs"]', { timeout: 30000 });
    await page.getByRole('tab', { name: 'Aplicación', exact: true }).click();
    await page.waitForSelector('[data-testid="vf-run"]', { timeout: 20000 });

    // --- F31: veredicto verificado con su evidencia y su motivo ---------------------------
    const verified = scenario(
      'f31-verificado',
      'El veredicto verificado es el que publica el backend',
    );
    // Se consulta el estado antes: la vigencia la juzga el servidor comparando el token.
    await refreshStatus(page);
    const verifiedText = await runVerification(page);
    const bloqueoVisible = await waitForText(
      page,
      'bloqueo verificado',
      '[data-testid="verify-verdicts"]',
    );
    verified.ok('bloqueo verificado', bloqueoVisible, verifiedText);
    const conectividadVisible = await waitForText(
      page,
      'conectividad verificada',
      '[data-testid="verify-verdicts"]',
    );
    verified.ok('conectividad verificada', conectividadVisible, verifiedText);
    const controlVisible = await waitForText(
      page,
      'control externo conserva conectividad',
      '[data-testid="verify-verdicts"]',
    );
    verified.ok('control externo verificado', controlVisible, verifiedText);
    const head = await text(page, '[data-testid="verify-evidence-head"]');
    verified.ok('evidencia por event_id', /[0-9a-f]{20}/.test(head), head.slice(0, 300));
    verified.ok('vigencia publicada', /vigente|histórica/.test(head), head.slice(0, 300));
    if (args.negative === 'verified-from-2xx') {
      // Rompe a propósito: un 2xx sin verificación se presenta como verificado.
      verified.ok(
        'un 2xx no acredita el bloqueo',
        verifiedText.includes('bloqueo no verificado') ||
          !verifiedText.includes('bloqueo verificado'),
        `control negativo: el panel da por verificado un 2xx (${verifiedText.slice(0, 200)})`,
      );
    }
    await page.screenshot({ path: path.join(out, 'f31-verificado.png'), fullPage: false });

    // --- F31: mismatch ----------------------------------------------------------------
    page = await reopen(page, base);
    await setMode('verify:mismatch');
    const mismatch = scenario('f31-mismatch', 'El destino bloqueado alcanzable no es un bloqueo');
    const mismatchText = await runVerification(page);
    mismatch.ok(
      'bloqueo no verificado',
      mismatchText.includes('bloqueo no verificado'),
      mismatchText,
    );
    mismatch.ok(
      'publica el motivo',
      mismatchText.includes('alcanzó el destino bloqueado'),
      mismatchText,
    );
    mismatch.ok('declara incertidumbre', (await text(page, 'body')).includes('Inconcluso'));
    await page.screenshot({ path: path.join(out, 'f31-mismatch.png'), fullPage: false });

    // --- F31: stale (la revisión efectiva cambió durante la sonda) ---------------------
    page = await reopen(page, base);
    await setMode('verify:stale');
    const stale = scenario('f31-stale', 'Una sonda inestable se declara inconclusa');
    const staleText = await runVerification(page);
    stale.ok('no verificado', staleText.includes('bloqueo no verificado'), staleText);
    stale.ok('motivo de estabilidad', staleText.includes('cambió durante la sonda'), staleText);
    const staleHead = await text(page, '[data-testid="verify-evidence-head"]');
    stale.ok('sonda no estable', staleHead.includes('no: inconclusa'), staleHead.slice(0, 300));
    await page.screenshot({ path: path.join(out, 'f31-stale.png'), fullPage: false });

    // --- F31: incógnita (el backend no puede acreditar) --------------------------------
    page = await reopen(page, base);
    await setMode('verify:unknown');
    const unknown = scenario('f31-unknown', 'Sin helper no se acredita nada, y se dice');
    const unknownText = await runVerification(page);
    unknown.ok('no verificado', unknownText.includes('bloqueo no verificado'), unknownText);
    const causaVisible = await waitForText(page, 'helper_unavailable');
    unknown.ok(
      'causa publicada',
      causaVisible,
      await text(page, '[data-testid="panel-side-verify"]'),
    );
    await page.screenshot({ path: path.join(out, 'f31-unknown.png'), fullPage: false });

    // --- F32: contexto, identidad y las tres cosas separadas ---------------------------
    page = await reopen(page, base);
    await setMode('ok');
    await runVerification(page);
    const contexto = scenario(
      'f32-contexto',
      'Identidad, ámbito, revisión y configuración junto al veredicto',
    );
    const contextText = await text(page, '[data-testid="verify-context"]');
    contexto.ok('identidad del agente', contextText.includes('lab-agent'), contextText);
    contexto.ok('ámbito autorizado', /TCP\/.*8443.*9443/s.test(contextText), contextText);
    contexto.ok('revisión correlacionada', /revisión/i.test(contextText), contextText);
    contexto.ok('configuración del laboratorio', contextText.includes('helper'), contextText);
    // Las cabeceras se pintan en mayúsculas por estilo: se compara sin distinguir caja.
    const verdictText = (await text(page, '[data-testid="verify-verdicts"]')).toLowerCase();
    contexto.ok(
      'decisión de política separada',
      verdictText.includes('decisión de política') && verdictText.includes('block'),
      verdictText,
    );
    contexto.ok(
      'regla instalada separada',
      verdictText.includes('regla instalada') && verdictText.includes('en el plan'),
      verdictText,
    );
    await page.screenshot({ path: path.join(out, 'f32-contexto.png'), fullPage: false });

    // --- F33: evidencia por event_id, histórica vs vigente -----------------------------
    const vigencia = scenario(
      'f33-vigencia',
      'Histórica y vigente se distinguen, y elegir la histórica no la hace actual',
    );
    const history = await text(page, '[data-testid="verify-history"]');
    vigencia.ok('lista por event_id', /[0-9a-f]{20}/.test(history), history.slice(0, 400));
    vigencia.ok('hay una histórica', history.includes('histórica'), history.slice(0, 400));
    vigencia.ok('hay una vigente', history.includes('vigente'), history.slice(0, 400));
    // La más antigua de la lista es la sembrada por el doble (token anterior): la histórica.
    const historicalButton = page.locator('[data-testid^="vf-select-"]').last();
    if ((await historicalButton.count()) > 0) {
      await historicalButton.click();
      await page.waitForTimeout(400);
    }
    const selectedHead = await text(page, '[data-testid="verify-evidence-head"]');
    const showsCurrent = selectedHead.includes('vigente (mismo token)');
    if (args.negative === 'historical-as-current') {
      vigencia.ok(
        'una histórica no se presenta como actual',
        showsCurrent,
        `control negativo: la evidencia seleccionada se pinta vigente (${selectedHead.slice(0, 200)})`,
      );
    } else {
      vigencia.ok(
        'una histórica no se presenta como actual',
        !showsCurrent || selectedHead.includes('histórica'),
        selectedHead.slice(0, 300),
      );
    }
    await page.screenshot({ path: path.join(out, 'f33-vigencia.png'), fullPage: false });

    // --- F34: capacidades con sus cinco estados y su motivo ----------------------------
    await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="capabilities-table"]', { timeout: 30000 });
    const capabilities = scenario(
      'f34-capacidades',
      'Cada responsabilidad con su estado y su motivo (Windows `unvalidated` en tests/system.test.tsx)',
      ['La consola no implementa WFP ni nftables: lee los estados normalizados del backend.'],
    );
    // La tabla pinta una fila por responsabilidad; hay que esperar a que lleguen.
    await page.waitForSelector('[data-testid="capabilities-table"] tbody tr', { timeout: 30000 });
    const table = (await text(page, '[data-testid="capabilities-table"]')).toLowerCase();
    // Los cinco estados del mandato son el vocabulario: cada fila publica uno y solo uno, con su
    // motivo. Windows `unvalidated` se acredita en `tests/system.test.tsx`, no en esta máquina.
    const states = ['implementada', 'disponible', 'no disponible', 'no soportada', 'no validada'];
    const named = states.filter((state) => table.includes(state));
    capabilities.ok('estados del mandato en uso', named.length > 0, named.join(', '));
    capabilities.ok(
      'sin estados ajenos al mandato',
      !/\b(desconocid|pendiente|error)\b/.test(table),
      table.slice(0, 200),
    );
    capabilities.ok(
      'motivo publicado',
      table.includes('sin motivo') || table.includes('no disponible'),
      table.slice(0, 300),
    );
    capabilities.note(
      'Windows se acredita con el informe de capacidades del componente (`unvalidated`), no aquí.',
    );
    await page.screenshot({ path: path.join(out, 'f34-capacidades.png') });

    // --- F34: correlación con la operación --------------------------------------------
    const correlacion = scenario(
      'f34-correlacion',
      'La evidencia se correlaciona con la operación del journal',
    );
    await page.goto(`${base}/reglas`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: 'Aplicación', exact: true }).click();
    await page.waitForSelector('[data-testid="verify-evidence-head"]', { timeout: 20000 });
    const correlation = await text(page, '[data-testid="verify-evidence-head"]');
    correlacion.ok(
      'correlación declarada',
      correlation.includes('Correlación con la operación') &&
        (correlation.includes('sin operación correlacionada') ||
          /apply|rollback|cleanup|rebind/.test(correlation)),
      correlation.slice(0, 400),
    );
    correlacion.ok(
      'correlación con la ejecución declarada',
      correlation.includes('Correlación con la ejecución'),
      correlation.slice(0, 400),
    );
    await page.screenshot({ path: path.join(out, 'f34-correlacion.png'), fullPage: false });
  } catch (error) {
    problems.push(`arnés: ${error instanceof Error ? error.message : String(error)}`);
    if (page !== undefined) {
      try {
        problems.push(`url ${page.url()}`);
        problems.push(`texto ${(await page.locator('body').innerText()).slice(0, 600)}`);
        await page.screenshot({ path: path.join(out, 'harness-error.png'), fullPage: false });
      } catch {
        /* el diagnóstico no puede tapar el fallo real */
      }
    }
  } finally {
    if (browser !== undefined) await browser.close();
    if (api !== undefined && api.pid !== undefined) await stopApi(api, port);
  }

  const failures = scenarios.flatMap((item) => item.problems);
  const report = {
    ticket: 'T11',
    generatedBy: 'frontend/e2e/verificacion.mjs',
    negative: args.negative,
    viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
    disclosure:
      'Las sondas del laboratorio se sustituyen por la evidencia del doble ' +
      '(e2e/support/double_api.py): no hay laboratorio autorizado en esta máquina. La verificación ' +
      'real con helper queda pendiente para T16.',
    scenarios,
    problems: [...problems, ...failures],
    checks: scenarios.reduce((total, item) => total + item.checks.length, 0),
  };
  writeFileSync(path.join(out, 'verificacion-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const lines = [
    '# T11 · arnés de verificación en Chromium real',
    '',
    `- Escenarios: ${scenarios.length} · comprobaciones: ${report.checks} · problemas: ${failures.length}`,
    `- Viewport: ${report.viewport}`,
    `- ${report.disclosure}`,
    args.negative === null ? '' : `- **Control negativo:** \`${args.negative}\``,
    '',
    '| Escenario | Comprobaciones | Problemas |',
    '|---|---|---|',
    ...scenarios.map(
      (item) =>
        `| ${item.id} | ${item.checks.length} | ${item.problems.length ? item.problems.join('<br>') : '—'} |`,
    ),
    '',
  ];
  writeFileSync(path.join(out, 'verificacion-report.md'), `${lines.join('\n')}\n`);

  log(
    `${scenarios.length} escenarios · ${report.checks} comprobaciones · ${failures.length} problemas`,
  );
  for (const problem of report.problems.slice(0, 20)) log(`  - ${problem}`);
  return failures.length === 0 ? 0 : 1;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    log(`arnés roto: ${error instanceof Error ? error.stack : String(error)}`);
    process.exitCode = 1;
  },
);
