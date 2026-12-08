#!/usr/bin/env node
/**
 * Arnés visual de la consola React frente a las capturas selladas del baseline (T00).
 *
 *   node e2e/run.mjs [--viewports 1440x900,1024x768] [--only trafico-default]
 *
 * Qué hace, con código de salida real:
 *  1. compila el frontend si el artefacto es anterior a las fuentes y arranca el stack **real**
 *     (`python -m aigate.api` sirviendo `dist`) sobre una copia del almacén demo del T00;
 *  2. captura los 11 estados × 4 viewports con las condiciones del protocolo (DPR 1, zoom 100 %,
 *     movimiento reducido, locale es-ES, TZ UTC, Chromium fijado) en `.aigate-evidence/T04/react`;
 *  3. comprueba **estructura** de cada estado (elementos, textos y conjunto exacto de columnas) y
 *     **geometría** (sidebar, cabecera, fila y cabecera de tabla, desbordamiento, solapes);
 *  4. compara píxel a píxel con `/…/T00/visual/<viewport>/<state>.png` y escribe
 *     `diff-report.json` y `diff-report.md` con el porcentaje por estado, las bandas donde difiere
 *     y el veredicto estructural justificado;
 *  5. sale con 1 si una comprobación falla, si falta el veredicto de un estado o si un estado está
 *     clasificado como inaceptable. Las diferencias clasificadas como aceptables no cambian el
 *     código de salida: el motivo va en el informe.
 *
 * No escribe en el directorio del T00 ni toca el árbol del repositorio (PYTHONDONTWRITEBYTECODE,
 * almacén y consola en un directorio temporal).
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { chromium } from 'playwright';

import { decodePng, imageStats, pixelDiff, sha256 } from './png.mjs';
import {
  BROWSER_ARGS,
  VIEWPORTS,
  buildIfNeeded,
  freePort,
  log,
  prepareState,
  startApi,
  stopApi,
  waitReady,
} from './stack.mjs';
import { MASKS, STATES } from './states.mjs';

const EVIDENCE = '/home/kali/Development/.aigate-evidence/T04';
const OUT = path.join(EVIDENCE, 'react');
const BASELINE = '/home/kali/Development/.aigate-evidence/T00/visual';
const STATE_DIR = '/tmp/aigate-t04-e2e';
const VERDICTS_FILE = path.join(import.meta.dirname, 'verdicts.json');

const problems = [];
const structural = [];

function parseArgs(argv) {
  const args = { viewports: null, only: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--viewports') args.viewports = argv[++i].split(',');
    else if (arg === '--only') args.only = argv[++i].split(',');
    else {
      problems.push(`argumento desconocido: ${arg}`);
    }
  }
  return args;
}

async function checkStructure(page, state) {
  const { present = [], absent = [], text = [], columns = [] } = state.checks ?? {};
  const facts = await page.evaluate(
    ({ present, absent, text, columns }) => {
      // `textContent`, no `innerText`: la comparación es sobre el texto escrito en el origen, y
      // `innerText` devuelve el texto tal como lo pinta CSS (`text-transform: uppercase` incluido).
      const body = document.body.textContent ?? '';
      return {
        missing: present.filter((selector) => document.querySelector(selector) === null),
        unexpected: absent.filter((selector) => document.querySelector(selector) !== null),
        missingText: text.filter((needle) => !body.includes(needle)),
        columns: columns.map((entry) => {
          const table = document.querySelector(`${entry.selector} table`);
          const headers =
            table === null
              ? null
              : Array.from(table.querySelectorAll('thead th')).map((cell) =>
                  cell.textContent.trim(),
                );
          const matches =
            headers !== null &&
            headers.length === entry.expected.length &&
            headers.every((header, index) => header === entry.expected[index]);
          return { selector: entry.selector, matches, headers };
        }),
      };
    },
    { present, absent, text, columns },
  );
  const failures = [
    ...facts.missing.map((selector) => `falta ${selector}`),
    ...facts.unexpected.map((selector) => `no esperado ${selector}`),
    ...facts.missingText.map((needle) => `falta el texto «${needle}»`),
    ...facts.columns
      .filter((entry) => !entry.matches)
      .map(
        (entry) =>
          `columnas de ${entry.selector}: ${JSON.stringify(entry.headers)} ≠ ${JSON.stringify(
            columns.find((item) => item.selector === entry.selector)?.expected,
          )}`,
      ),
  ];
  structural.push({ state: state.id, failures, columns: facts.columns });
  return failures;
}

/**
 * Geometría y colisiones.
 *
 * Las medidas vienen del V11 del baseline (sidebar 238/204, cabecera 62, fila 58, cabecera de
 * tabla 32). A ≤1180 px la cabecera crece en dos filas por diseño, así que su altura solo se exige
 * a partir de 1280 px.
 */
async function checkGeometry(page, viewport) {
  const facts = await page.evaluate(() => {
    const box = (element) => {
      if (element === null) return null;
      const rect = element.getBoundingClientRect();
      return {
        top: Math.round(rect.top * 100) / 100,
        left: Math.round(rect.left * 100) / 100,
        right: Math.round(rect.right * 100) / 100,
        bottom: Math.round(rect.bottom * 100) / 100,
        width: Math.round(rect.width * 100) / 100,
        height: Math.round(rect.height * 100) / 100,
      };
    };
    const main = document.querySelector('main');
    const sidebar = document.querySelector('aside');
    const topbar = main === null ? null : main.querySelector(':scope > header');
    const chips = topbar === null ? [] : Array.from(topbar.querySelectorAll('span'));
    // Solo las tablas de columnas fijas: la de reglas envuelve texto y su alto es del contenido.
    const table =
      document.querySelector('[data-testid="events-table"] table') ??
      document.querySelector('[data-testid="history-table"] table');
    const rows = table === null ? [] : Array.from(table.querySelectorAll('tbody tr'));
    const hero = document.querySelector('main section');
    const metrics = document.querySelectorAll('main article');
    const fixed = Array.from(document.querySelectorAll('body *')).filter((node) => {
      const style = getComputedStyle(node);
      return style.position === 'fixed' && node.getBoundingClientRect().width > 0;
    });
    return {
      sidebar: box(sidebar),
      main: box(main),
      topbar: box(topbar),
      hero: box(hero),
      chipOverflow:
        topbar === null
          ? []
          : chips
              .map((chip) => ({
                text: chip.textContent.trim(),
                box: box(chip),
                parent: box(topbar),
              }))
              .filter(
                (chip) =>
                  chip.box.right > chip.parent.right + 1 || chip.box.left < chip.parent.left - 1,
              )
              .map((chip) => chip.text),
      table: {
        head: table === null ? null : box(table.querySelector('thead th')),
        row: rows.length === 0 ? null : box(rows[0]),
        rows: rows.length,
      },
      metricMinHeight:
        metrics.length === 0
          ? null
          : Math.min(...Array.from(metrics).map((node) => node.getBoundingClientRect().height)),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      fixed: fixed.map((node) => ({
        tag: node.tagName,
        class: String(node.className),
        box: box(node),
      })),
    };
  });

  const failures = [];
  const expectWidth = viewport.width >= 1181 ? 238 : 204;
  if (facts.sidebar === null) failures.push('no hay menú lateral');
  else if (Math.abs(facts.sidebar.width - expectWidth) > 0.5) {
    failures.push(`sidebar ${facts.sidebar.width} px ≠ ${expectWidth} px`);
  }
  if (facts.main === null) failures.push('no hay contenido principal');
  else if (facts.sidebar !== null && facts.main.left < facts.sidebar.right - 0.5) {
    failures.push(
      `el contenido se solapa con el menú (${facts.main.left} < ${facts.sidebar.right})`,
    );
  }
  if (facts.topbar === null) failures.push('no hay cabecera de vista');
  else if (viewport.width >= 1280 && Math.abs(facts.topbar.height - 62) > 0.5) {
    failures.push(`cabecera ${facts.topbar.height} px ≠ 62 px`);
  }
  if (facts.chipOverflow.length > 0)
    failures.push(`chips fuera de la cabecera: ${facts.chipOverflow.join(', ')}`);
  if (facts.scrollWidth > facts.innerWidth + 1) {
    failures.push(`desbordamiento horizontal: ${facts.scrollWidth} > ${facts.innerWidth}`);
  }
  if (facts.hero !== null && facts.hero.height < 150) {
    failures.push(`hero ${facts.hero.height} px < 150 px`);
  }
  if (facts.metricMinHeight !== null && facts.metricMinHeight < 133) {
    failures.push(`tarjeta de métrica ${facts.metricMinHeight} px < 133 px`);
  }
  if (facts.table.row !== null) {
    // V11 mide 58/32 px a partir de 1280; a ≤1180 el baseline reduce el relleno de celda (9/8 px)
    // y la fila baja a ~54 px con la cabecera en ~30 px.
    const expectedRow = viewport.width >= 1280 ? 58 : 56;
    const expectedHead = viewport.width >= 1280 ? 32 : 30;
    if (Math.abs(facts.table.row.height - expectedRow) > 2) {
      failures.push(`fila de tabla ${facts.table.row.height} px ≠ ${expectedRow} px`);
    }
    if (facts.table.head !== null && Math.abs(facts.table.head.height - expectedHead) > 2) {
      failures.push(`cabecera de tabla ${facts.table.head.height} px ≠ ${expectedHead} px`);
    }
  }
  for (const node of facts.fixed) {
    if (facts.main !== null && node.box.right > facts.main.left + 0.5 && node.tag !== 'ASIDE') {
      failures.push(`elemento fijo ${node.tag} solapa el contenido`);
    }
  }
  return { facts, failures };
}

/** Una captura con sus invariantes de protocolo (dimensiones, peso, colores, DPR, zoom, movimiento). */
async function captureState(page, viewport, state, dir) {
  const maskSelectors = (state.masks ?? [])
    .map((name) => MASKS[name]?.selector)
    .filter((selector) => selector !== undefined);
  const resolved = [];
  for (const selector of maskSelectors) {
    const locator = page.locator(selector);
    if ((await locator.count()) > 0) resolved.push(locator.first());
  }
  const file = path.join(dir, `${state.id}.png`);
  const geometry = await page.evaluate(() => ({
    devicePixelRatio: window.devicePixelRatio,
    zoom: window.visualViewport ? window.visualViewport.scale : null,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    animations: document.getAnimations().length,
  }));
  await page.screenshot({
    path: file,
    fullPage: false,
    animations: 'disabled',
    caret: 'hide',
    scale: 'css',
    mask: resolved,
    maskColor: '#ff00ff',
  });
  const buffer = readFileSync(file);
  const png = decodePng(buffer);
  const stats = imageStats(png);
  const failures = [];
  if (png.width !== viewport.width || png.height !== viewport.height) {
    failures.push(`dimensiones ${png.width}x${png.height}`);
  }
  if (buffer.length < 10 * 1024) failures.push(`peso ${buffer.length} B`);
  if (stats.dominantShare > 0.95 || stats.distinctColors < 64) {
    failures.push(
      `imagen sospechosa: ${stats.distinctColors} colores, dominante ${stats.dominantShare}`,
    );
  }
  if (geometry.devicePixelRatio !== 1) failures.push(`DPR ${geometry.devicePixelRatio}`);
  if (geometry.zoom !== 1) failures.push(`zoom ${geometry.zoom}`);
  if (!geometry.reducedMotion) failures.push('prefers-reduced-motion no activo');
  if (geometry.animations !== 0) failures.push(`animaciones activas: ${geometry.animations}`);
  return {
    file,
    png,
    record: {
      file: path.relative(OUT, file),
      state: state.id,
      label: state.label,
      view: state.view,
      viewport: viewport.name,
      width: png.width,
      height: png.height,
      bytes: buffer.length,
      sha256: sha256(buffer),
      image: { width: png.width, height: png.height, ...stats },
      geometry,
      masks: (state.masks ?? []).filter((name) => MASKS[name] !== undefined),
      url: page.url(),
    },
    failures,
  };
}

function readVerdicts() {
  if (!existsSync(VERDICTS_FILE)) return {};
  return JSON.parse(readFileSync(VERDICTS_FILE, 'utf8'));
}

function reportMarkdown({ shots, diffs, verdicts, geometry, browser }) {
  const lines = [];
  lines.push('# T04 · slice 2 — diff visual de la consola React frente al baseline (T00)');
  lines.push('');
  lines.push(`Chromium ${browser} headless · 11 estados × 4 viewports · capturas en \`${OUT}\`.`);
  lines.push('');
  lines.push('## Por estado y viewport');
  lines.push('');
  lines.push(
    '| Estado | Viewport | % píxeles distintos | % con desfase vertical óptimo | Desfase | Bandas de mayor diferencia | Veredicto |',
  );
  lines.push('| --- | --- | ---: | ---: | ---: | --- | --- |');
  for (const shot of shots) {
    const diff = diffs.find(
      (entry) => entry.state === shot.state && entry.viewport === shot.viewport,
    );
    const bands = (diff?.worstBands ?? [])
      .map((band) => `y ${band.from}-${band.to}: ${(band.share * 100).toFixed(1)} %`)
      .join(' · ');
    const verdict = verdicts[shot.state]?.verdict ?? 'sin clasificar';
    const aligned =
      diff === undefined || diff.bestShiftShare === undefined
        ? '—'
        : (diff.bestShiftShare * 100).toFixed(2);
    const shift = diff === undefined || diff.bestShift === undefined ? '—' : `${diff.bestShift} px`;
    lines.push(
      `| ${shot.state} | ${shot.viewport} | ${diff === undefined ? '—' : (diff.differShare * 100).toFixed(2)} | ${aligned} | ${shift} | ${bands || '—'} | ${verdict} |`,
    );
  }
  lines.push('');
  lines.push('## Veredictos estructurales');
  lines.push('');
  const byState = new Map();
  for (const shot of shots) byState.set(shot.state, true);
  for (const id of byState.keys()) {
    const verdict = verdicts[id];
    lines.push(`### \`${id}\``);
    lines.push('');
    lines.push(
      verdict === undefined ? 'Sin clasificar.' : `**${verdict.verdict}** · ${verdict.reason}`,
    );
    lines.push('');
  }
  lines.push('## Comprobaciones de geometría');
  lines.push('');
  lines.push('| Viewport | Comprobación | Resultado |');
  lines.push('| --- | --- | --- |');
  for (const entry of geometry) {
    for (const check of entry.checks) {
      lines.push(
        `| ${entry.viewport} | ${check.name} | ${check.ok ? 'ok' : 'FALLA'} (${check.detail}) |`,
      );
    }
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const viewports = VIEWPORTS.filter(
    (viewport) => args.viewports === null || args.viewports.includes(viewport.name),
  );
  const states = STATES.filter((state) => args.only === null || args.only.includes(state.id));

  buildIfNeeded();
  const storeDigest = prepareState(STATE_DIR);
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const api = startApi({ port, stateDir: STATE_DIR });
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  const shots = [];
  const diffs = [];
  const geometryReport = [];
  let browser;
  let browserVersion = 'desconocida';
  try {
    const health = await waitReady(port, api, STATE_DIR);
    log(
      `API en ${base} (pid ${api.pid}) · frontend ${health.frontend.state} · almacén ${storeDigest.slice(0, 8)}`,
    );
    browser = await chromium.launch({ headless: true, args: BROWSER_ARGS });
    browserVersion = browser.version();
    log(`Chromium ${browserVersion}`);
    for (const viewport of viewports) {
      const dir = path.join(OUT, viewport.name);
      mkdirSync(dir, { recursive: true });
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 1,
        locale: 'es-ES',
        timezoneId: 'UTC',
        colorScheme: 'dark',
        reducedMotion: 'reduce',
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(String(error)));
      for (const state of states) {
        log(`${viewport.name} · ${state.id}`);
        await state.run(page, base);
        const structureFailures = await checkStructure(page, state);
        for (const failure of structureFailures) {
          problems.push(`${viewport.name}/${state.id}: ${failure}`);
        }
        if (
          state.id === 'trafico-default' ||
          state.id === 'reglas-borrador' ||
          state.id === 'reglas-historial'
        ) {
          const { facts, failures } = await checkGeometry(page, viewport);
          geometryReport.push({
            viewport: viewport.name,
            state: state.id,
            checks: [
              {
                name: 'sidebar 238/204 px',
                ok: !failures.some((failure) => failure.startsWith('sidebar')),
                detail: `${facts.sidebar?.width ?? '—'} px`,
              },
              {
                name: 'cabecera 62 px (≥1280)',
                ok: !failures.some((failure) => failure.startsWith('cabecera')),
                detail: `${facts.topbar?.height ?? '—'} px`,
              },
              {
                name: 'fila 58 px / cabecera 32 px',
                ok: !failures.some(
                  (failure) =>
                    failure.includes('fila de tabla') || failure.includes('cabecera de tabla'),
                ),
                detail: `fila ${facts.table.row?.height ?? '—'} · th ${facts.table.head?.height ?? '—'}`,
              },
              {
                name: 'sin desbordamiento horizontal',
                ok: facts.scrollWidth <= facts.innerWidth + 1,
                detail: `${facts.scrollWidth} ≤ ${facts.innerWidth + 1}`,
              },
              {
                name: 'sin solape menú/contenido ni fijos',
                ok: !failures.some((failure) => failure.includes('solapa')),
                detail: `${facts.fixed.length} elemento(s) fijo(s)`,
              },
              {
                name: 'chips dentro de la cabecera',
                ok: facts.chipOverflow.length === 0,
                detail: facts.chipOverflow.length === 0 ? 'ok' : facts.chipOverflow.join(', '),
              },
              {
                name: 'hero ≥150 px y tarjetas ≥133 px',
                ok: !failures.some(
                  (failure) => failure.includes('hero') || failure.includes('métrica'),
                ),
                detail: `hero ${facts.hero?.height ?? '—'} · métrica ${facts.metricMinHeight ?? '—'}`,
              },
            ],
          });
          for (const failure of failures)
            problems.push(`${viewport.name}/${state.id} (geometría): ${failure}`);
        }
        const captured = await captureState(page, viewport, state, dir);
        for (const failure of captured.failures) {
          problems.push(`${viewport.name}/${state.id} (captura): ${failure}`);
        }
        if (pageErrors.length > 0) {
          problems.push(
            `${viewport.name}/${state.id}: errores de página ${pageErrors.join(' | ')}`,
          );
          pageErrors.length = 0;
        }
        shots.push({ ...captured.record, structureFailures });
        const baselineFile = path.join(BASELINE, viewport.name, `${state.id}.png`);
        if (existsSync(baselineFile)) {
          const baseline = decodePng(readFileSync(baselineFile));
          diffs.push({
            state: state.id,
            viewport: viewport.name,
            ...pixelDiff(captured.png, baseline),
          });
        } else {
          diffs.push({
            state: state.id,
            viewport: viewport.name,
            comparable: false,
            reason: 'sin captura del baseline',
          });
          problems.push(`${viewport.name}/${state.id}: no hay captura del baseline`);
        }
      }
      await context.close();
    }
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    await stopApi(api, port).catch((error) => problems.push(String(error)));
    rmSync(STATE_DIR, { recursive: true, force: true });
  }

  const verdicts = readVerdicts();
  const manifest = {
    ticket: 'T04',
    slice: 2,
    generated_at_utc: new Date().toISOString(),
    harness: 'frontend/e2e/run.mjs',
    browser: { name: 'chromium', version: browserVersion, headless: true, args: BROWSER_ARGS },
    platform: { os: process.platform, arch: process.arch, node: process.version },
    stack: {
      module: 'python -m aigate.api',
      served_frontend: 'AIGATE_CONSOLE_DIR = copia de frontend/dist',
      policy_store_source: 'var/demo/policy (el mismo del T00)',
      policy_store_digest: storeDigest,
    },
    conditions: {
      viewports: viewports.map((viewport) => viewport.name),
      device_scale_factor: 1,
      locale: 'es-ES',
      timezone: 'UTC',
      color_scheme: 'dark',
      reduced_motion: 'reduce',
      screenshot: 'recorte de viewport, PNG sin pérdida, scale=css',
      masks: Object.entries(MASKS).map(([id, spec]) => ({ id, ...spec, color: '#ff00ff' })),
    },
    shots,
    diffs,
    problems,
  };
  writeFileSync(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(
    path.join(OUT, 'diff-report.json'),
    `${JSON.stringify({ verdicts, diffs, geometry: geometryReport, problems }, null, 2)}\n`,
  );
  writeFileSync(
    path.join(OUT, 'diff-report.md'),
    reportMarkdown({ shots, diffs, verdicts, geometry: geometryReport, browser: browserVersion }),
  );

  const unacceptable = Object.entries(verdicts).filter(
    ([, verdict]) => verdict.verdict === 'unacceptable',
  );
  const unclassified = STATES.filter((state) => verdicts[state.id] === undefined).map(
    (state) => state.id,
  );
  for (const id of unclassified) problems.push(`estado sin veredicto: ${id}`);
  for (const [id, verdict] of unacceptable)
    problems.push(`estado inaceptable: ${id} — ${verdict.reason}`);

  log(`${shots.length} capturas · ${diffs.length} comparaciones · ${problems.length} problema(s)`);
  log(`informe: ${path.join(OUT, 'diff-report.md')}`);
  if (problems.length > 0) {
    for (const problem of problems) log(`  - ${problem}`);
    process.exitCode = 1;
  }
}

await main();
