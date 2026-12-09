#!/usr/bin/env node
/**
 * Evidencia por paso del tutorial en Chromium real (`tour_browser` del ticket T05).
 *
 *   node e2e/tours.mjs [--evidence-dir DIR] [--only tour1,tour2] [--negative missing-anchor|clipped-card]
 *
 * Qué hace, con código de salida real:
 *  1. compila el frontend si el artefacto está atrasado y arranca el stack **real** (`python -m
 *     aigate.api` sirviendo `dist`) sobre una copia del almacén demo; el catálogo se lee del código
 *     fuente (`content.ts`) con el mismo empaquetador del proyecto, así que la lista de pasos no se
 *     duplica en el arnés;
 *  2. para **cada paso de cada recorrido publicado** entra por dónde entra el operador (el botón
 *     «?» → centro de ayuda → empezar), espera a que el motor resuelva el objetivo y comprueba:
 *     el anclaje existe exactamente una vez, es visible, está en el viewport, y el resaltado
 *     envuelve su rectángulo; la tarjeta está entera dentro del viewport, no invade el objetivo y
 *     queda pegada a él (o centrada si el paso no tiene objetivo);
 *  3. por recorrido ejerce `Siguiente`, `Anterior`, `Cerrar` + reanudación desde el centro de ayuda,
 *     desplazamiento y cambio de viewport (recolocación) y el final del recorrido;
 *  4. no acepta ni una mutación de red (POST/PUT/PATCH/DELETE) durante un paso;
 *  5. guarda una captura por paso en `<evidencia>/steps/<recorrido>/<paso>.png` y escribe
 *     `tours-report.json` / `tours-report.md` con el resultado por paso;
 *  6. sale con 1 si algo falla. Con `--negative` se ejecuta un **control negativo** sobre una copia
 *     de trabajo del navegador (renombrar el anclaje del paso, o empujar la tarjeta fuera del
 *     viewport): el arnés tiene que detectarlo y salir con 1.
 */

import { build } from 'esbuild';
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
  startApi,
  stopApi,
  waitReady,
} from './stack.mjs';

const DEFAULT_EVIDENCE = '/home/kali/Development/.aigate-evidence/T05';
const STATE_DIR = '/tmp/aigate-t05-tours';
/** Viewport de la evidencia (1440×900, el mismo del protocolo visual) y el estrecho del resize. */
const VIEWPORT = { width: 1440, height: 900 };
const NARROW = { width: 1024, height: 768 };
/** Hueco declarado entre tarjeta y objetivo (`CARD_GAP` del motor) con su tolerancia de pintado. */
const CARD_GAP = 16;
const GAP_TOLERANCE = 6;
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const problems = [];
const stepResults = [];
const tourResults = [];

function parseArgs(argv) {
  const args = {
    evidence: process.env.AIGATE_EVIDENCE_DIR ?? DEFAULT_EVIDENCE,
    only: null,
    negative: null,
    negativeStep: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--evidence-dir') args.evidence = argv[++index];
    else if (arg === '--only') args.only = argv[++index].split(',');
    else if (arg === '--negative') args.negative = argv[++index];
    else if (arg === '--negative-step') args.negativeStep = argv[++index];
    else problems.push(`argumento desconocido: ${arg}`);
  }
  if (args.negative !== null && !['missing-anchor', 'clipped-card'].includes(args.negative)) {
    problems.push(`control negativo desconocido: ${args.negative}`);
  }
  return args;
}

/**
 * Catálogo publicado, leído de la fuente con esbuild (el empaquetador del proyecto, ya presente
 * por Vite). El arnés no repite la lista de pasos: si el contenido cambia, la evidencia cambia.
 */
async function loadCatalog() {
  const result = await build({
    entryPoints: [path.join(ROOT, 'frontend/src/features/tours/content.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text;
  const module = await import(
    `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
  );
  return module.TOUR_CATALOG;
}

/** Espera a que el layout se estabilice (fuentes y firma de geometría repetida). */
async function settle(page) {
  await page.evaluate(() => document.fonts.ready.then(() => document.fonts.status));
  let previous = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const signature = await page.evaluate(() =>
      [
        window.scrollY,
        document.documentElement.scrollHeight,
        Array.from(document.querySelectorAll('main > *, footer, [data-panel]'))
          .map((node) => Math.round(node.getBoundingClientRect().top))
          .join(','),
      ].join('|'),
    );
    if (signature === previous) break;
    previous = signature;
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(120);
}

async function openRoute(page, base, route) {
  await page.goto(`${base}${route}`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('nav[aria-label="Operaciones"]', { timeout: 60000 });
  await page.waitForFunction(() => document.body.innerText.length > 600, null, { timeout: 60000 });
  await settle(page);
}

/** El detalle solo existe con un evento inspeccionado: se elige uno, como haría el operador. */
async function selectFirstEvent(page) {
  const inspector = page.locator('[data-testid="detail-event"]');
  await inspector.waitFor({ state: 'visible', timeout: 45000 });
  const value = await inspector.locator('option').nth(1).getAttribute('value');
  await inspector.selectOption(value);
  await page.waitForSelector('[data-panel="panel-events-detail"]', { timeout: 45000 });
  await settle(page);
}

/** Abre el centro de ayuda (menú → centro) y arranca el recorrido indicado. */
async function startTour(page, tourId) {
  await page.locator('[data-testid="tour-help"]').click();
  await page.waitForSelector('[data-testid="tour-help-menu"]', { timeout: 15000 });
  await page.locator('[data-testid="tour-help-center"]').click();
  await page.waitForSelector('[data-testid="tour-center"]', { timeout: 15000 });
  await page.locator(`[data-testid="tour-help-start"][data-tour-step="${tourId}"]`).click();
  await page.waitForSelector('[data-testid="tour-card"]', { timeout: 20000 });
}

/**
 * Hechos del paso, medidos en el documento: tarjeta, resaltado, objetivo y viewport. Todo se
 * resuelve en una sola evaluación para que la foto sea de un único instante.
 */
async function readStep(page, target) {
  return page.evaluate((selector) => {
    const box = (node) => {
      const rect = node.getBoundingClientRect();
      return {
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
        right: rect.right,
        bottom: rect.bottom,
      };
    };
    const card = document.querySelector('[data-tour-card]');
    const ring = document.querySelector('[data-testid="tour-ring"]');
    const matches =
      selector === null
        ? []
        : Array.from(document.querySelectorAll(`[data-tour-id="${selector}"]`));
    const element = matches[0] ?? null;
    const style = element === null ? null : getComputedStyle(element);
    return {
      cardText: card === null ? null : card.textContent,
      card: card === null ? null : box(card),
      alert: card === null ? null : (card.querySelector('[role="alert"]')?.textContent ?? null),
      ring: ring === null ? null : box(ring),
      targetCount: matches.length,
      target: element === null ? null : box(element),
      targetTag: element === null ? null : element.tagName.toLowerCase(),
      targetLabel:
        element === null
          ? null
          : (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 120),
      targetVisible:
        element === null
          ? false
          : style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            Number(style.opacity) > 0 &&
            element.getClientRects().length > 0,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollY: window.scrollY,
      scrollHeight: document.documentElement.scrollHeight,
      stepNumber:
        card === null ? null : (/Paso (\d+) de (\d+)/.exec(card.textContent ?? '')?.[1] ?? null),
      stepCount:
        card === null ? null : (/Paso (\d+) de (\d+)/.exec(card.textContent ?? '')?.[2] ?? null),
    };
  }, target);
}

/** Área de intersección de dos rectángulos. */
function overlapArea(a, b) {
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return width <= 0 || height <= 0 ? 0 : width * height;
}

/**
 * Veredicto de un paso. Devuelve la lista de fallos y el detalle de cada comprobación, porque el
 * informe tiene que distinguir «no comprobado» de «correcto».
 */
function assessStep(step, facts) {
  const issues = [];
  const checks = [];
  const add = (name, ok, detail) => {
    checks.push({ check: name, ok, detail });
    if (!ok) issues.push(`${name}: ${detail}`);
  };

  if (facts.card === null) {
    add('tarjeta del paso presente', false, 'no hay [data-tour-card]');
    return { issues, checks };
  }
  if (facts.alert !== null) {
    add('objetivo resuelto', false, `el motor declara: ${facts.alert}`);
    return { issues, checks };
  }

  const viewport = facts.viewport;
  // La tarjeta tiene que estar entera dentro del viewport.
  const cardInside =
    facts.card.left >= -0.5 &&
    facts.card.top >= -0.5 &&
    facts.card.right <= viewport.width + 0.5 &&
    facts.card.bottom <= viewport.height + 0.5;
  add(
    'tarjeta dentro del viewport',
    cardInside,
    `tarjeta ${JSON.stringify(facts.card)} · viewport ${viewport.width}×${viewport.height}`,
  );

  if (step.target === null) {
    // Intro: la tarjeta va centrada y no hay objetivo que invadir.
    const centerX = facts.card.left + facts.card.width / 2;
    const centerY = facts.card.top + facts.card.height / 2;
    const centered =
      Math.abs(centerX - viewport.width / 2) <= 2 && Math.abs(centerY - viewport.height / 2) <= 2;
    add('intro centrada', centered, `centro (${centerX}, ${centerY})`);
    return { issues, checks };
  }

  add(
    'anclaje único',
    facts.targetCount === 1,
    `${facts.targetCount} elementos con [data-tour-id="${step.target}"]`,
  );
  if (facts.target === null) return { issues, checks };

  add('objetivo visible', facts.targetVisible, `${facts.targetTag} · "${facts.targetLabel}"`);

  // Dentro del viewport: o cabe entero, o es más alto que la ventana y se muestra desde arriba.
  const target = facts.target;
  const fitsHeight = target.height <= viewport.height - 32;
  const insideViewport =
    target.top >= -1 &&
    target.top <= viewport.height - 32 &&
    (fitsHeight ? target.bottom <= viewport.height + 1 : true);
  add(
    'objetivo dentro del viewport',
    insideViewport,
    `objetivo ${JSON.stringify(target)} · cabe entero: ${fitsHeight}`,
  );

  // El resaltado envuelve el rectángulo del objetivo (anillo a 10 px, recortado al viewport).
  if (facts.ring === null) {
    add('resaltado presente', false, 'no hay [data-testid="tour-ring"]');
  } else {
    const ring = facts.ring;
    const encloses =
      ring.left <= target.left + 0.5 &&
      ring.top <= target.top + 0.5 &&
      ring.right >= target.right - 0.5 &&
      ring.bottom >= target.bottom - 0.5;
    const tight =
      target.left - ring.left <= 14 && target.top - ring.top <= 14 && ring.left <= target.left;
    add('resaltado sobre el objetivo', encloses && tight, `anillo ${JSON.stringify(ring)}`);
  }

  // Sin solapamiento indebido y pegada al objetivo (o, si no cabe, es el caso degenerado del
  // motor: la tarjeta se centra para seguir siendo legible).
  const area = overlapArea(facts.card, target);
  add('tarjeta sin invadir el objetivo', area === 0, `solape ${Math.round(area)} px²`);
  const gapX = Math.max(facts.card.left - target.right, target.left - facts.card.right, 0);
  const gapY = Math.max(facts.card.top - target.bottom, target.top - facts.card.bottom, 0);
  const gap = Math.max(gapX, gapY);
  const adjacent = gap <= CARD_GAP + GAP_TOLERANCE;
  add(
    'tarjeta anclada al objetivo',
    area === 0 && adjacent,
    `hueco ${Math.round(gap)} px (esperado ≤ ${CARD_GAP + GAP_TOLERANCE})`,
  );

  return { issues, checks };
}

/** La tarjeta entera dentro del viewport. */
function cardInsideViewport(facts) {
  return (
    facts.card !== null &&
    facts.card.left >= -0.5 &&
    facts.card.top >= -0.5 &&
    facts.card.right <= facts.viewport.width + 0.5 &&
    facts.card.bottom <= facts.viewport.height + 0.5
  );
}

/**
 * El resaltado sigue al objetivo tras mover el documento: el anillo conserva su separación
 * respecto al objetivo, o queda recortado exactamente en el borde del viewport por el que el
 * objetivo se ha ido. Un resaltado «congelado» en la posición anterior no cumple ninguna de las dos.
 */
function ringTracksTarget(before, after) {
  if (after.ring === null || after.target === null) return false;
  if (before.ring === null || before.target === null) return false;
  const sameLeft =
    Math.abs(after.ring.left - after.target.left - (before.ring.left - before.target.left)) <= 1;
  const sameWidth =
    Math.abs(after.ring.width - after.target.width - (before.ring.width - before.target.width)) <=
    1;
  const sameTop =
    Math.abs(after.ring.top - after.target.top - (before.ring.top - before.target.top)) <= 1;
  const clippedAbove = after.ring.top <= 0.5 && after.target.top < 0;
  const clippedBelow =
    after.ring.bottom >= after.viewport.height - 0.5 && after.target.bottom > after.viewport.height;
  return sameLeft && sameWidth && (sameTop || clippedAbove || clippedBelow);
}

/**
 * Cambia el viewport dejando que el layout se asiente.
 *
 * Un arrastre de ventana emite decenas de `resize`; un salto programático único puede disparar el
 * `requestAnimationFrame` del motor con las métricas anteriores (el navegador emite el evento antes
 * de aplicar el tamaño nuevo). Se emiten dos eventos más —uno de 1 px y la vuelta— para que la
 * última medida sea del layout definitivo, que es lo que ve el operador al arrastrar.
 */
async function resizeSettled(page, size) {
  await page.setViewportSize(size);
  await page.waitForTimeout(250);
  await page.setViewportSize({ width: size.width + 1, height: size.height });
  await page.waitForTimeout(250);
  await page.setViewportSize(size);
  await page.waitForTimeout(400);
}

/** Recolocación: la tarjeta sigue dentro del viewport y el resaltado sigue al objetivo. */
async function checkRecompute(page, step) {
  const checks = [];
  const issues = [];
  const add = (name, ok, detail) => {
    checks.push({ change: name, ok, detail });
    if (!ok) issues.push(`${name}: ${detail}`);
  };

  const sample = async () => readStep(page, step.target);
  const before = await sample();

  const scrolled = await page.evaluate(() => {
    window.scrollTo(0, Math.min(240, Math.max(0, document.documentElement.scrollHeight - 250)));
    return window.scrollY;
  });
  await page.waitForTimeout(450);
  const afterScroll = await sample();
  if (scrolled > 0 && before.target !== null) {
    add(
      `desplazamiento (scrollY ${afterScroll.scrollY})`,
      cardInsideViewport(afterScroll) && ringTracksTarget(before, afterScroll),
      `tarjeta dentro: ${cardInsideViewport(afterScroll)} · resaltado sigue al objetivo: ${ringTracksTarget(before, afterScroll)}`,
    );
  } else {
    add(
      'desplazamiento',
      cardInsideViewport(afterScroll),
      'la vista no admite desplazamiento (n/a)',
    );
  }

  // Un arrastre de ventana emite decenas de `resize`; un salto programático único puede disparar el
  // `requestAnimationFrame` del motor con las métricas anteriores (el navegador emite el evento
  // antes de aplicar el tamaño nuevo). Se emiten dos eventos más —uno de 1 px y la vuelta— para que
  // la última medida sea del layout definitivo, que es lo que ve el operador al arrastrar.
  await resizeSettled(page, NARROW);
  const narrowed = await sample();
  const narrowOk =
    cardInsideViewport(narrowed) &&
    (narrowed.target === null || ringTracksTarget(before, narrowed));
  add(
    `resize ${NARROW.width}×${NARROW.height}`,
    narrowOk,
    `tarjeta dentro: ${cardInsideViewport(narrowed)} · resaltado recolocado: ${
      narrowed.target === null ? 'n/a' : ringTracksTarget(before, narrowed)
    } · target ${JSON.stringify(narrowed.target)} · anillo ${JSON.stringify(narrowed.ring)}`,
  );

  await resizeSettled(page, VIEWPORT);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  const restored = await sample();
  const restoreOk =
    cardInsideViewport(restored) &&
    (restored.target === null || ringTracksTarget(before, restored));
  add(
    'vuelta al viewport original',
    restoreOk,
    `tarjeta dentro: ${cardInsideViewport(restored)} · resaltado recolocado: ${
      restored.target === null ? 'n/a' : ringTracksTarget(before, restored)
    }`,
  );

  return { checks, issues };
}

/** Guarda una captura del estado del paso y falla si no se pudo escribir. */
async function capture(page, file) {
  mkdirSync(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file, animations: 'disabled' });
  return file;
}

async function clickNext(page, label) {
  const card = page.locator('[data-tour-card]');
  await card.locator('button', { hasText: label }).click();
}

/** Recorre un recorrido completo desde el centro de ayuda. */
async function runTour(page, base, tour, options) {
  const result = { tour: tour.id, level: tour.level, steps: [], interactions: [], ok: true };
  const mutations = [];
  page.on('request', (request) => {
    if (MUTATING_METHODS.has(request.method()))
      mutations.push(`${request.method()} ${request.url()}`);
  });

  const first = tour.steps[0];
  await openRoute(page, base, first.view === 'reglas' ? '/reglas' : '/');
  const needsDetail = tour.steps.some((step) => step.target === 'detail-panel');
  if (needsDetail) await selectFirstEvent(page);

  // Control negativo 1: el anclaje del primer paso no existe (se renombra en esta sesión del
  // navegador, sin tocar el repositorio). El motor tiene que declararlo y el arnés fallar.
  if (options.negative === 'missing-anchor' && options.negativeStep === first.id) {
    await page.evaluate((selector) => {
      const node = document.querySelector(`[data-tour-id="${selector}"]`);
      if (node !== null) node.setAttribute('data-tour-id', 'tour-anchor-renamed-by-harness');
    }, first.target);
  }

  await startTour(page, tour.id);

  for (const [index, step] of tour.steps.entries()) {
    await page.waitForFunction(
      (expected) => {
        const card = document.querySelector('[data-tour-card]');
        if (card === null) return false;
        const found = /Paso (\d+) de/.exec(card.textContent ?? '');
        return found !== null && Number(found[1]) === expected;
      },
      index + 1,
      { timeout: 20000 },
    );
    // El motor resuelve el objetivo de forma asíncrona: o aparece el resaltado, o el error explícito.
    await page
      .waitForFunction(
        () =>
          document.querySelector('[data-testid="tour-ring"]') !== null ||
          document.querySelector('[data-tour-card] [role="alert"]') !== null,
        null,
        { timeout: 12000 },
      )
      .catch(() => undefined);
    await page.waitForTimeout(150);

    const started = Date.now();
    mutations.length = 0;
    const facts = await readStep(page, step.target);

    // Control negativo 2: se empuja la tarjeta fuera del viewport para comprobar que el arnés lo ve.
    if (options.negative === 'clipped-card' && options.negativeStep === step.id) {
      await page.evaluate(() => {
        const card = document.querySelector('[data-tour-card]');
        if (card !== null) card.style.top = '1600px';
      });
      await page.waitForTimeout(120);
    }

    const measured =
      options.negative === 'clipped-card' && options.negativeStep === step.id
        ? await readStep(page, step.target)
        : facts;
    const { issues, checks } = assessStep(step, measured);
    const screenshot = await capture(
      page,
      path.join(options.evidence, 'steps', tour.id, `${step.id}.png`),
    );

    result.steps.push({
      step: step.id,
      title: step.title,
      target: step.target,
      reach: step.reach ?? 'required',
      view: step.view,
      tab: step.tab ?? null,
      position: step.position ?? 'auto',
      screenshot,
      checks,
      issues,
      durationMs: Date.now() - started,
      networkMutations: [...mutations],
      targetLabel: measured.targetLabel,
      targetTag: measured.targetTag,
      cardText: measured.cardText,
    });
    for (const issue of issues) problems.push(`${tour.id}/${step.id}: ${issue}`);
    if (issues.length > 0) result.ok = false;

    // Sin mutaciones de red durante el paso: el tutorial explica, no escribe.
    const stepMutations = [...mutations];
    if (stepMutations.length > 0) {
      problems.push(`${tour.id}/${step.id}: mutación de red ${stepMutations.join(', ')}`);
      result.ok = false;
    }

    if (issues.length > 0) break;

    // Interacciones: una vez por recorrido, en el primer paso.
    if (index === 0) {
      const recompute = await checkRecompute(page, step);
      result.interactions.push({
        kind: 'recompute',
        checks: recompute.checks,
        ok: recompute.issues.length === 0,
      });
      for (const issue of recompute.issues)
        problems.push(`${tour.id}/${step.id} (recolocación): ${issue}`);
      if (recompute.issues.length > 0) result.ok = false;

      // Cerrar (Escape) deja el paso guardado y el centro de ayuda ofrece reanudarlo.
      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-tour-card]', { state: 'detached', timeout: 15000 });
      const paused = await page.evaluate(() =>
        JSON.parse(window.localStorage.getItem('aigate.tours.v2') ?? '{}'),
      );
      const entry = paused?.tours?.[tour.id];
      const persisted = entry?.status === 'paused' && entry?.step === index;
      result.interactions.push({
        kind: 'cerrar+reanudar',
        checks: [
          { change: 'progreso guardado', ok: persisted, detail: JSON.stringify(entry ?? null) },
        ],
        ok: persisted,
      });
      if (!persisted) {
        problems.push(
          `${tour.id}/${step.id}: el progreso no guardó el cierre (${JSON.stringify(entry)})`,
        );
        result.ok = false;
      }

      await page.locator('[data-testid="tour-help"]').click();
      await page.waitForSelector('[data-testid="tour-help-menu"]', { timeout: 15000 });
      await page.locator('[data-testid="tour-help-center"]').click();
      const row = page.locator(`[data-testid="tour-help-start"][data-tour-step="${tour.id}"]`);
      await row.waitFor({ state: 'visible', timeout: 15000 });
      const label = (await row.textContent())?.trim() ?? '';
      const resumed = label === 'Reanudar';
      if (!resumed) {
        problems.push(`${tour.id}: el centro de ayuda ofrece «${label}» en vez de Reanudar`);
      }
      // La propia fila arranca el recorrido desde el paso guardado y cierra el centro.
      await row.click();
      await page.waitForSelector('[data-tour-card]', { timeout: 20000 });
      await page.waitForFunction(
        (expected) => {
          const card = document.querySelector('[data-tour-card]');
          const found = card === null ? null : /Paso (\d+) de/.exec(card.textContent ?? '');
          return found !== null && Number(found[1]) === expected;
        },
        index + 1,
        { timeout: 20000 },
      );
      result.interactions.push({
        kind: 'reanudar',
        checks: [{ change: 'reanuda en el paso guardado', ok: resumed, detail: label }],
        ok: resumed,
      });
      if (!resumed) result.ok = false;
    }

    // Anterior y Siguiente: en el segundo paso, para ejercer los dos sentidos.
    if (index === 1) {
      await clickNext(page, 'Anterior');
      await page.waitForFunction(
        () => /Paso 1 de/.test(document.querySelector('[data-tour-card]')?.textContent ?? ''),
        null,
        { timeout: 15000 },
      );
      const back = (await readStep(page, tour.steps[0].target)).stepNumber === '1';
      await clickNext(page, 'Siguiente');
      await page.waitForFunction(
        () => /Paso 2 de/.test(document.querySelector('[data-tour-card]')?.textContent ?? ''),
        null,
        { timeout: 15000 },
      );
      result.interactions.push({
        kind: 'anterior+siguiente',
        checks: [
          {
            change: 'vuelve al paso anterior y avanza',
            ok: back,
            detail: `paso ${back ? 1 : '?'} → 2`,
          },
        ],
        ok: back,
      });
      if (!back) {
        problems.push(`${tour.id}: «Anterior» no volvió al paso 1`);
        result.ok = false;
      }
    } else if (tour.steps.length === 1) {
      // Un recorrido de un solo paso no tiene paso anterior: el control existe y está deshabilitado.
      const anterior = page.locator('[data-tour-card] button', { hasText: 'Anterior' });
      const present = (await anterior.count()) === 1;
      const disabled = present && (await anterior.isDisabled());
      result.interactions.push({
        kind: 'anterior',
        checks: [
          {
            change: '«Anterior» presente y deshabilitado en el paso 1',
            ok: disabled,
            detail: `presente: ${present} · deshabilitado: ${disabled}`,
          },
        ],
        ok: disabled,
      });
      if (!disabled) {
        problems.push(`${tour.id}: «Anterior» no está deshabilitado en el único paso`);
        result.ok = false;
      }
    }

    if (index < tour.steps.length - 1) {
      await clickNext(page, 'Siguiente');
      continue;
    }
    // Último paso: finalizar deja el recorrido completado.
    await clickNext(page, 'Finalizar');
    await page.waitForSelector('[data-tour-card]', { state: 'detached', timeout: 15000 });
    const finished = await page.evaluate(
      (id) =>
        JSON.parse(window.localStorage.getItem('aigate.tours.v2') ?? '{}')?.tours?.[id]?.status,
      tour.id,
    );
    const completed = finished === 'finished';
    result.interactions.push({
      kind: 'finalizar',
      checks: [{ change: 'recorrido completado', ok: completed, detail: String(finished) }],
      ok: completed,
    });
    if (!completed) {
      problems.push(`${tour.id}: el recorrido no quedó completado (${String(finished)})`);
      result.ok = false;
    }
  }

  tourResults.push(result);
  return result;
}

function reportMarkdown(meta, negative) {
  const lines = [];
  lines.push('# T05 · evidencia por paso en Chromium');
  lines.push('');
  lines.push(`- Árbol: \`${meta.sha}\` · navegador: ${meta.browser}`);
  lines.push(
    `- Viewport base: ${VIEWPORT.width}×${VIEWPORT.height} · resize a ${NARROW.width}×${NARROW.height}`,
  );
  lines.push(`- Recorridos: ${tourResults.length} · pasos ejecutados: ${stepResults.length}`);
  lines.push(`- Resultado: **${problems.length === 0 ? 'OK' : `${problems.length} problema(s)`}**`);
  if (negative !== null) lines.push(`- Control negativo: \`${negative}\``);
  lines.push('');
  lines.push('| Recorrido | Paso | Objetivo | Anclaje | Tarjeta | Red | Captura |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const result of tourResults) {
    for (const step of result.steps) {
      const anchor = step.checks.find((check) => check.check === 'anclaje único');
      const card = step.checks.find((check) => check.check === 'tarjeta dentro del viewport');
      lines.push(
        `| \`${result.tour}\` | \`${step.step}\` | \`${step.target ?? '—'}\` | ${
          anchor === undefined ? '—' : anchor.ok ? 'ok' : 'FALLA'
        } | ${card === undefined ? '—' : card.ok ? 'ok' : 'FALLA'} | ${
          step.networkMutations.length === 0 ? 'sin mutaciones' : step.networkMutations.join(', ')
        } | \`${path.relative(meta.evidence, step.screenshot)}\` |`,
      );
    }
  }
  lines.push('');
  lines.push('## Interacciones por recorrido');
  lines.push('');
  for (const result of tourResults) {
    lines.push(`### \`${result.tour}\``);
    lines.push('');
    for (const interaction of result.interactions) {
      lines.push(
        `- ${interaction.ok ? 'ok' : '**FALLA**'} · \`${interaction.kind}\` · ${interaction.checks
          .map((check) => `${check.change}: ${check.detail}`)
          .join(' · ')}`,
      );
    }
    lines.push('');
  }
  if (problems.length > 0) {
    lines.push('## Problemas');
    lines.push('');
    for (const problem of problems) lines.push(`- ${problem}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const catalog = await loadCatalog();
  const only = args.only === null ? null : new Set(args.only);
  const tours = catalog.tours.filter((tour) => only === null || only.has(tour.id));

  buildIfNeeded();
  const storeDigest = prepareState(STATE_DIR);
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const api = startApi({ port, stateDir: STATE_DIR });
  const evidence = args.evidence;
  rmSync(path.join(evidence, 'steps'), { recursive: true, force: true });
  mkdirSync(evidence, { recursive: true });

  const negative = args.negative;
  const negativeStep = args.negativeStep ?? (negative === 'clipped-card' ? 't-hero' : 't-hero');

  let browser;
  try {
    const health = await waitReady(port, api, STATE_DIR);
    log(`API en ${base} · frontend ${health.frontend.state} · almacén ${storeDigest.slice(0, 8)}`);
    browser = await chromium.launch({ headless: true, args: BROWSER_ARGS });
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      locale: 'es-ES',
      timezoneId: 'UTC',
      colorScheme: 'dark',
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));

    for (const tour of tours) {
      log(`recorrido ${tour.id} (${tour.steps.length} pasos)`);
      const result = await runTour(page, base, tour, { evidence, negative, negativeStep });
      stepResults.push(...result.steps);
      if (pageErrors.length > 0) {
        problems.push(`${tour.id}: errores de página ${pageErrors.join(' | ')}`);
        pageErrors.length = 0;
      }
    }

    const sha = process.env.AIGATE_SHA ?? 'árbol de trabajo';
    writeFileSync(
      path.join(evidence, 'tours-report.json'),
      `${JSON.stringify(
        {
          sha,
          browser: browser.version(),
          viewport: VIEWPORT,
          narrow: NARROW,
          negative,
          negativeStep,
          totals: {
            tours: tourResults.length,
            steps: stepResults.length,
            problems: problems.length,
            checks: stepResults.reduce((sum, step) => sum + step.checks.length, 0),
          },
          tours: tourResults,
          problems,
        },
        null,
        2,
      )}\n`,
    );
    writeFileSync(
      path.join(evidence, 'tours-report.md'),
      reportMarkdown({ sha, browser: browser.version(), evidence }, negative),
    );
    log(
      `${tourResults.length} recorridos · ${stepResults.length} pasos · ${problems.length} problema(s)`,
    );
    log(`informe: ${path.join(evidence, 'tours-report.md')}`);
    if (problems.length > 0) process.exitCode = 1;
  } finally {
    if (browser !== undefined) await browser.close().catch(() => undefined);
    await stopApi(api, port).catch((error) => problems.push(String(error)));
  }
}

await main();
