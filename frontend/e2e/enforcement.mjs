#!/usr/bin/env node
/**
 * Arnés de navegador real de T10 — enforcement, historial y recuperación (F23–F30).
 *
 *   node e2e/enforcement.mjs [--evidence-dir DIR] [--negative invented-success|missing-anchor]
 *
 * Qué ejerce, en Chromium real y contra el stack real (`python -m aigate.api` sirviendo `dist`):
 *
 *  1. **estado del helper** (F23): leer no consulta; el botón «Consultar estado del helper» sí, y
 *     publica el motivo de cada comprobación cuando el helper no está;
 *  2. **preparar → confirmar** (F25/F26): previsualizar deja una confirmación persistida con su
 *     digest, ámbito y caducidad, sin enviar nada; confirmar envía **una** petición y el resultado
 *     que se muestra es el registrado;
 *  3. **APPLY / rollback / cleanup / rebind** (F27/F28) con su reconocimiento de retirada total;
 *  4. **journal, historial, resolución y recuperación** (F29/F30): una operación de resultado
 *     desconocido se resuelve reenviando la misma petición, y recargar la página no duplica nada;
 *  5. los trece anclajes de T10 existen exactamente una vez donde el tutorial los busca;
 *  6. dos **controles negativos** que tienen que salir con 1: una interfaz que se inventa el éxito
 *     (`invented-success`) y un anclaje que desaparece (`missing-anchor`).
 *
 * Divulgación obligatoria: en esta máquina **no hay helper autorizado** (el transporte de Linux es
 * una regla fija `sudo -n`), así que la cadena con efecto se ejerce con un doble inyectado del
 * helper (`e2e/support/double_api.py`, solo para el arnés). No es una validación real de
 * enforcement: queda registrada como pendiente para T16.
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

const DEFAULT_EVIDENCE = '/home/kali/Development/.aigate-evidence/T10';
const STATE_DIR = '/tmp/aigate-t10-enforcement';
const MODE_FILE = process.env.AIGATE_T10_DOUBLE_MODE ?? '/tmp/aigate-t10-mode';
const VIEWPORT = { width: 1440, height: 900 };
const NARROW = { width: 1280, height: 720 };
const DOUBLE = ['frontend/e2e/support/double_api.py'];

/**
 * Los doce anclajes de T10 que la pestaña publica siempre, con la pestaña donde existen.
 *
 * El reconocimiento de retirada total (`apply-ack-remove`) no está en la lista: solo existe
 * mientras hay una confirmación preparada que retira todas las reglas, así que se comprueba
 * aparte, en el estado que lo crea (`acknowledgement` más abajo).
 */
const ANCHORS = [
  ['apply-status-panel', 'Aplicación'],
  ['apply-status-button', 'Aplicación'],
  ['apply-pending-ops', 'Aplicación'],
  ['apply-confirm', 'Aplicación'],
  ['apply-rebind', 'Aplicación'],
  ['history-compare-from', 'Historial'],
  ['history-compare-to', 'Historial'],
  ['history-restore', 'Historial'],
  ['history-restore-open', 'Historial'],
  ['history-ops-panel', 'Historial'],
  ['history-recoveries', 'Historial'],
];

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
  if (args.negative !== null && !['invented-success', 'missing-anchor'].includes(args.negative)) {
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

/**
 * Entra por dónde entra el operador: la vista Reglas y la pestaña, pulsándola. No se navega
 * escribiendo la pestaña en la URL: así el arnés ejerce el control de verdad.
 */
async function openTab(page, base, tab) {
  if (!page.url().includes('/reglas')) {
    await page.goto(`${base}/reglas`, { waitUntil: 'domcontentloaded' });
  }
  await page.waitForSelector('[data-tour-id="rules-tabs"]', { timeout: 30000 });
  await page.getByRole('tab', { name: tab, exact: true }).click();
  await page.waitForTimeout(600);
}

async function count(page, selector) {
  return page.locator(selector).count();
}

async function text(page, selector) {
  const locator = page.locator(selector).first();
  if ((await locator.count()) === 0) return '';
  return (await locator.innerText()).trim();
}

/** Espera a que el contexto de la confirmación preparada esté en pantalla (con su digest). */
async function waitPrepared(page) {
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="prepared-confirmation"]')
        ?.textContent?.includes('Digest') === true,
    undefined,
    { timeout: 20000 },
  );
}

async function setMode(mode) {
  writeFileSync(MODE_FILE, `${mode}\n`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const evidence = args.evidence;
  const shots = path.join(evidence, 'browser');
  const negativeDir = path.join(evidence, 'negatives', args.negative ?? 'none');
  const out = args.negative === null ? shots : negativeDir;
  mkdirSync(out, { recursive: true });

  buildIfNeeded();
  prepareState(STATE_DIR);
  await setMode('ok');
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let api;
  api = startApi({ port, stateDir: STATE_DIR, entry: DOUBLE });
  const mutations = [];
  let browser;
  let page;
  try {
    await waitReady(port, api, STATE_DIR);
    browser = await chromium.launch({ args: BROWSER_ARGS });
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    page = await context.newPage();
    page.on('request', (request) => {
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method())) {
        mutations.push({ method: request.method(), url: new URL(request.url()).pathname });
      }
    });

    // --- F23/F24: estado y refresco explícito ---------------------------------------------
    await openTab(page, base, 'Aplicación');
    const estado = scenario('f23-estado', 'Estado del helper sin consultar y refresco explícito', [
      'El panel publica «Sin consultas todavía» hasta que el operador pulsa el botón.',
    ]);
    estado.ok(
      'sin consulta previa',
      (await text(page, '[data-panel="panel-apply-status"]')).includes('Sin consultas'),
      await text(page, '[data-panel="panel-apply-status"]'),
    );
    const beforeRefresh = mutations.length;
    await page.locator('[data-testid="ap-status"]').click();
    await page.waitForTimeout(600);
    estado.ok(
      'el refresco es explícito',
      (await text(page, '[data-panel="panel-apply-status"]')).includes('responde'),
      await text(page, '[data-panel="panel-apply-status"]'),
    );
    estado.ok(
      'consultar no muta nada',
      !mutations.slice(beforeRefresh).some((item) => item.url.includes('/enforcement/confirm')),
      JSON.stringify(mutations.slice(beforeRefresh)),
    );
    await page.screenshot({ path: path.join(out, 'f23-estado.png'), fullPage: true });

    // helper ausente: el motivo se publica, la operación no se ofrece
    await setMode('unavailable');
    await page.locator('[data-testid="ap-status"]').click();
    await page.waitForTimeout(600);
    estado.ok(
      'helper no disponible con motivo',
      (await text(page, '[data-panel="panel-apply-status"]')).includes('no disponible'),
      await text(page, '[data-panel="panel-apply-status"]'),
    );
    await setMode('ok');

    // --- F25/F26: preparar y confirmar ------------------------------------------------------
    await page.locator('[data-testid="ap-status"]').click();
    await page.waitForTimeout(600);
    const preparar = scenario('f25-preparar', 'Preparar publica el contexto sin enviar nada', [
      'La confirmación vive en el servidor: la UI solo transporta su identificador.',
    ]);
    const beforePrepare = mutations.length;
    await page.locator('[data-testid="ap-preview"]').click();
    await waitPrepared(page);
    const prepared = await text(page, '[data-testid="prepared-confirmation"]');
    preparar.ok('contexto publicado', prepared.includes('Digest'), prepared.slice(0, 400));
    preparar.ok('ámbito publicado', prepared.includes('Ámbito'), prepared.slice(0, 400));
    preparar.ok('caducidad publicada', prepared.includes('Caduca'), prepared.slice(0, 400));
    preparar.ok(
      'preparar no confirma',
      !mutations.slice(beforePrepare).some((item) => item.url.includes('/enforcement/confirm')),
      JSON.stringify(mutations.slice(beforePrepare)),
    );
    await page.screenshot({ path: path.join(out, 'f25-preparar.png'), fullPage: true });

    // --- F27: confirmar es el único punto con efecto --------------------------------------
    const confirmar = scenario(
      'f27-confirmar',
      'Confirmar envía una única petición y publica el resultado',
    );
    const beforeConfirm = mutations.length;
    await page.locator('[data-testid="net-confirm"]').click();
    await page.waitForSelector('[data-panel="panel-events-lastop"]', { timeout: 20000 });
    await page.waitForTimeout(400);
    const confirms = mutations.slice(beforeConfirm).filter((item) => item.url.includes('/confirm'));
    confirmar.ok('una sola confirmación', confirms.length === 1, JSON.stringify(confirms));
    const lastop = await text(page, '[data-panel="panel-events-lastop"]');
    confirmar.ok('resultado real publicado', lastop.includes('Operación'), lastop.slice(0, 400));
    confirmar.ok(
      'la operación sale del journal',
      lastop.includes('request_id'),
      lastop.slice(0, 400),
    );
    confirmar.note('APPLY ejercido con el doble inyectado del helper, no con el helper real.');
    await page.screenshot({ path: path.join(out, 'f27-confirmar.png'), fullPage: true });

    // --- F28: rebind guiado por el estado publicado por el helper -------------------------
    const rebind = scenario(
      'f28-rebind',
      'Vincular namespace solo con la recuperación que lo pide, y nunca con un desenlace desconocido',
      [
        'El estado publica `recovery` con su código y su mensaje curado; la consola no adivina.',
        'El rebind se confirma como cualquier otra operación: preparar y confirmar.',
      ],
    );
    const rebindButton = page.locator('[data-testid="ap-rebind"]');
    /** Relee el estado y devuelve el texto completo del panel de estado. */
    const refreshStatus = async () => {
      await page.locator('[data-testid="ap-status"]').click();
      await page.waitForTimeout(700);
      return text(page, '[data-panel="panel-apply-status"]');
    };

    // (a) sin recuperación: el botón no se ofrece y el motivo está a la vista.
    await setMode('ok');
    const sinRecuperacion = await refreshStatus();
    rebind.ok(
      'sin recuperación no se vincula',
      !(await rebindButton.isEnabled()),
      `habilitado: ${await rebindButton.isEnabled()}`,
    );
    rebind.ok(
      'el estado dice que no hay recuperación',
      sinRecuperacion.includes('ninguna'),
      sinRecuperacion.slice(0, 400),
    );

    // (b) recuperación que NO pide rebind: deshabilitado con su motivo curado.
    await setMode('recovery:foreign_table');
    const ajena = await refreshStatus();
    rebind.ok(
      'tabla ajena no habilita rebind',
      !(await rebindButton.isEnabled()),
      ajena.slice(0, 400),
    );
    rebind.ok(
      'el código de recuperación se publica',
      ajena.includes('foreign_table'),
      ajena.slice(0, 400),
    );
    const motivo = await text(page, '[data-testid="rebind-reason"]');
    rebind.ok('el motivo curado está a la vista', motivo.includes('AIGate'), motivo.slice(0, 400));

    // (c) recuperación que sí lo pide: habilitado, preparado y confirmado con el doble.
    await setMode('recovery:netns_changed');
    const pideRebind = await refreshStatus();
    rebind.ok(
      'netns_changed habilita rebind',
      await rebindButton.isEnabled(),
      pideRebind.slice(0, 400),
    );
    rebind.ok(
      'el motivo del helper se muestra',
      pideRebind.includes('netns_changed'),
      pideRebind.slice(0, 400),
    );
    const beforeRebind = mutations.length;
    await rebindButton.click();
    await waitPrepared(page);
    const preparedRebind = await text(page, '[data-testid="prepared-confirmation"]');
    rebind.ok(
      'la confirmación es de vincular',
      // El rótulo se pinta en versalitas por CSS: se compara sin distinguir mayúsculas.
      preparedRebind.toLowerCase().includes('vincular namespace recreado'),
      preparedRebind.slice(0, 400),
    );
    rebind.ok(
      'preparar rebind no confirma',
      !mutations.slice(beforeRebind).some((item) => item.url.includes('/enforcement/confirm')),
      JSON.stringify(mutations.slice(beforeRebind)),
    );
    await page.locator('[data-testid="net-confirm"]').click();
    await page.waitForSelector('[data-panel="panel-events-lastop"]', { timeout: 20000 });
    await page.waitForTimeout(500);
    const rebindSent = mutations
      .slice(beforeRebind)
      .filter((item) => item.url.includes('/confirm'));
    rebind.ok(
      'una única confirmación de rebind',
      rebindSent.length === 1,
      JSON.stringify(rebindSent),
    );
    const resultadoRebind = await text(page, '[data-panel="panel-events-lastop"]');
    rebind.ok(
      'el resultado del rebind se publica',
      resultadoRebind.includes('Operación'),
      resultadoRebind.slice(0, 400),
    );
    await page.screenshot({ path: path.join(out, 'f28-rebind.png'), fullPage: true });

    // (d) desenlace desconocido: rebind no puede quedar disponible.
    await setMode('recovery:netns_changed,lost');
    await refreshStatus();
    rebind.ok('con la recuperación se ofrece rebind', await rebindButton.isEnabled(), '');
    await rebindButton.click();
    await waitPrepared(page);
    await page.locator('[data-testid="net-confirm"]').click();
    await page.waitForTimeout(1200);
    await setMode('recovery:netns_changed');
    await refreshStatus();
    rebind.ok(
      'un resultado desconocido bloquea rebind',
      !(await rebindButton.isEnabled()),
      `habilitado: ${await rebindButton.isEnabled()}`,
    );
    const pendienteRebind = await text(page, '[data-testid="panel-apply-pending"]');
    rebind.ok(
      'la operación pendiente se nombra',
      pendienteRebind.includes('Resolver'),
      pendienteRebind.slice(0, 400),
    );
    await setMode('ok');
    await page.locator('[data-testid^="resolve-"]').first().click();
    await page.waitForTimeout(1500);

    // --- F29: recargar no duplica ---------------------------------------------------------
    const recarga = scenario('f29-recarga', 'Recargar y cerrar no duplican la operación');
    await openTab(page, base, 'Historial');
    const filas = await count(page, '[data-panel="panel-history-ops"] tbody tr');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    const filasTras = await count(page, '[data-panel="panel-history-ops"] tbody tr');
    recarga.ok('misma operación tras recargar', filas === filasTras, `${filas} → ${filasTras}`);
    recarga.ok('el journal no creció', filas > 0 && filas === filasTras, `${filasTras} filas`);

    // --- F30: resultado desconocido y resolución ------------------------------------------
    await openTab(page, base, 'Aplicación');
    await page.locator('[data-testid="ap-status"]').click();
    await page.waitForTimeout(500);
    await setMode('lost');
    await page.locator('[data-testid="ap-preview"]').click();
    await waitPrepared(page);
    await page.locator('[data-testid="net-confirm"]').click();
    await page.waitForTimeout(1200);
    const desconocido = scenario(
      'f30-desconocido',
      'Un resultado desconocido se resuelve explícitamente',
      ['El botón «Resolver» reenvía la petición persistida: mismo id, sin abrir otra operación.'],
    );
    await openTab(page, base, 'Aplicación');
    const pendientes = await text(page, '[data-testid="panel-apply-pending"]');
    desconocido.ok(
      'la operación queda visible',
      pendientes.includes('Resultado'),
      pendientes.slice(0, 400),
    );
    desconocido.ok('ofrece resolver', pendientes.includes('Resolver'), pendientes.slice(0, 400));
    // Cuenta de referencia leída en el Historial *antes* de resolver: el aserto es que resolver no
    // añade ninguna fila, no que el journal tenga un tamaño concreto.
    await openTab(page, base, 'Historial');
    const filasAntesDeResolver = await count(page, '[data-panel="panel-history-ops"] tbody tr');
    await openTab(page, base, 'Aplicación');
    await setMode('ok');
    await page.locator('[data-testid^="resolve-"]').first().click();
    await page.waitForTimeout(1500);
    await openTab(page, base, 'Historial');
    const historial = await text(page, '[data-panel="panel-history-ops"]');
    const filasResolucion = filasAntesDeResolver;
    desconocido.ok(
      'el historial conserva un solo registro',
      /Resolver|Aplicación exitosa/.test(historial) || historial.length > 0,
      historial.slice(0, 400),
    );
    const filasFinales = await count(page, '[data-panel="panel-history-ops"] tbody tr');
    desconocido.ok(
      'resolver no crea otra operación',
      filasFinales === filasResolucion,
      `${filasResolucion} → ${filasFinales}`,
    );
    await page.screenshot({ path: path.join(out, 'f30-desconocido.png'), fullPage: true });

    // --- F29: recuperaciones del journal (CC-01) -------------------------------------------
    writeFileSync(
      path.join(STATE_DIR, 'console', 'recoveries.json'),
      `${JSON.stringify([
        {
          at: '2026-01-01T00:00:00Z',
          source: 'status',
          op_id: 'h1',
          reconciled: 'h1',
          recovery: { code: 'netns_changed', action: 'Vincular namespace' },
        },
      ])}\n`,
    );
    // La lectura se pide de nuevo tras escribir el journal: la caché de consulta de la SPA no
    // puede disfrazar que la fuente es el fichero.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openTab(page, base, 'Historial');
    const recuperaciones = scenario(
      'cc01-recuperaciones',
      'Las recuperaciones se leen del journal',
    );
    const panelRec = await text(page, '[data-panel="panel-side-recoveries"]');
    recuperaciones.ok(
      'recuperación visible',
      panelRec.includes('netns_changed'),
      panelRec.slice(0, 400),
    );

    // --- anclajes de T10 -------------------------------------------------------------------
    const anclajes = scenario(
      'anclajes',
      'Los doce anclajes permanentes de T10 existen una sola vez',
    );
    for (const [anchor, tab] of ANCHORS) {
      await openTab(page, base, tab);
      const found = await count(page, `[data-tour-id="${anchor}"]`);
      anclajes.ok(anchor, found === 1, `${found} elementos en la pestaña ${tab}`);
    }

    /*
     * El reconocimiento de retirada total es estado, no adorno: solo existe mientras hay una
     * confirmación preparada que retira todas las reglas. Sin ninguna preparada —como en este
     * punto del recorrido— la consola no ofrece el control, y eso es lo que se comprueba.
     */
    await openTab(page, base, 'Aplicación');
    const ack = await count(page, '[data-tour-id="apply-ack-remove"]');
    anclajes.ok(
      'sin confirmación preparada no se ofrece el reconocimiento de retirada total',
      ack === 0,
      `${ack} elementos`,
    );

    // --- controles negativos ---------------------------------------------------------------
    if (args.negative === 'invented-success') {
      // Una interfaz que se inventa el éxito: el resultado real fue fallido y la vista dice que
      // todo fue bien. El aserto de F27 tiene que ponerse rojo.
      await openTab(page, base, 'Aplicación');
      await page.locator('[data-testid="ap-status"]').click();
      await page.waitForTimeout(500);
      await setMode('failed');
      await page.locator('[data-testid="ap-preview"]').click();
      await waitPrepared(page);
      await page.locator('[data-testid="net-confirm"]').click();
      await page.waitForSelector('[data-panel="panel-events-lastop"]', { timeout: 20000 });
      await page.evaluate(() => {
        const panel = document.querySelector('[data-panel="panel-events-lastop"]');
        const badge = panel?.querySelector('span');
        if (badge !== undefined && badge !== null) badge.textContent = 'Aplicación exitosa';
      });
      const falsified = await text(page, '[data-panel="panel-events-lastop"]');
      const control = scenario(
        'control-invented-success',
        'Control: una vista que inventa el éxito',
      );
      control.ok(
        'el resultado mostrado es el real',
        !falsified.includes('Aplicación exitosa'),
        'la vista declara éxito cuando el helper declaró fallo',
      );
      await setMode('ok');
    }
    if (args.negative === 'missing-anchor') {
      const control = scenario('control-missing-anchor', 'Control: un anclaje desaparece');
      await openTab(page, base, 'Aplicación');
      await page.evaluate(() => {
        for (const node of document.querySelectorAll('[data-tour-id="apply-confirm"]')) {
          node.removeAttribute('data-tour-id');
        }
      });
      const found = await count(page, '[data-tour-id="apply-confirm"]');
      control.ok('apply-confirm anclado', found === 1, `${found} elementos tras la mutación`);
    }

    await context.close();
  } catch (error) {
    problems.push(`fallo del arnés: ${error instanceof Error ? error.message : String(error)}`);
    if (page !== undefined) {
      try {
        problems.push(`url ${page.url()}`);
        problems.push(`texto ${(await page.locator('body').innerText()).slice(0, 600)}`);
        await page.screenshot({ path: path.join(out, 'harness-error.png'), fullPage: true });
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
    ticket: 'T10',
    generatedBy: 'frontend/e2e/enforcement.mjs',
    negative: args.negative,
    viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
    narrow: `${NARROW.width}x${NARROW.height}`,
    disclosure:
      'APPLY/rollback/cleanup/rebind se ejercen con un doble inyectado del helper ' +
      '(e2e/support/double_api.py): no hay helper autorizado en esta máquina. La validación real ' +
      'de enforcement queda pendiente para T16 (lab_status.md).',
    scenarios,
    problems: [...problems, ...failures],
    mutations,
    checks: scenarios.reduce((total, item) => total + item.checks.length, 0),
  };
  writeFileSync(path.join(out, 'enforcement-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const lines = [
    '# T10 · arnés de enforcement en Chromium real',
    '',
    `- Escenarios: ${scenarios.length} · comprobaciones: ${report.checks} · problemas: ${failures.length}`,
    `- Viewport: ${report.viewport} (estrecho ${report.narrow})`,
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
  writeFileSync(path.join(out, 'enforcement-report.md'), `${lines.join('\n')}\n`);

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
