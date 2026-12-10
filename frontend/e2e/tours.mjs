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
 *  5. guarda **capturas representativas** (un paso por recorrido en `shots/`) y **todas las de
 *     error** (`errors/<recorrido>-<paso>.png`), más el ofrecimiento de primer acceso; el aserto
 *     automático de cada paso es la garantía, la captura es la muestra (directiva de aceleración);
 *  6. comprueba el **ofrecimiento de primer acceso** (`tour_runtime.js:376-405`): tarjeta, marca
 *     `offered` persistida al pintarla, descarte sin arrancar nada y sin repetición al recargar;
 *  7. sale con 1 si algo falla. Con `--negative` se ejecuta un **control negativo** sobre una copia
 *     de trabajo (renombrar el anclaje del paso, empujar la tarjeta fuera del viewport, un objetivo
 *     ficticio presente en el contenido y ausente del DOM, o una mutación de red): el arnés tiene
 *     que detectarlo y salir con 1 por **ese** aserto.
 */

import { build } from 'esbuild';
import { execSync } from 'node:child_process';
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
  startApi,
  stopApi,
  waitReady,
} from './stack.mjs';

const DEFAULT_EVIDENCE = '/home/kali/Development/.aigate-evidence/T05';
const STATE_DIR = '/tmp/aigate-t05-tours';
/** Eventos de la fuente que el arnés carga para que exista el paginador (más de una página de 25). */
const WIDE_EVENTS = 30;
const WIDE_FIXTURE = '/tmp/aigate-t05-events-paginado.json';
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
  if (
    args.negative !== null &&
    !['missing-anchor', 'clipped-card', 'fictitious-target', 'mutation'].includes(args.negative)
  ) {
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

/**
 * Objetivo ficticio: el contenido declara un `data-tour-id` que el DOM no tiene.
 *
 * Es el control negativo que demuestra que el arnés mide el DOM real y no se cree la lista de
 * pasos: si aceptara el identificador del contenido, un tutorial con un anclaje inventado pasaría
 * la evidencia sin resaltar nada. El aserto que tiene que fallar es «anclaje único».
 */
const FICTITIOUS_TARGET = 'tour-fictitious-anchor';

function withFictitiousTarget(catalog, stepId) {
  return {
    ...catalog,
    tours: catalog.tours.map((tour) => ({
      ...tour,
      steps: tour.steps.map((step) =>
        step.id === stepId ? { ...step, target: FICTITIOUS_TARGET } : step,
      ),
    })),
  };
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

/**
 * Elige un valor en un selector simple de la consola.
 *
 * El control es un combobox de solo selección: abre su lista al pulsarlo y cada opción publica
 * `data-value` y un `data-testid` derivado del campo (`<testId>-option-<valor>`).
 */
async function pickOption(page, testId, value) {
  await page.getByTestId(testId).click();
  await page.getByTestId(`${testId}-option-${value}`).click();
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

/** SHA corto del árbol que se está evidenciando (la evidencia queda atada al commit). */
function gitSha() {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'desconocido';
  }
}

/**
 * Carga por la zona de arrastre una fuente de `WIDE_EVENTS` eventos, clonando el primero del
 * fixture de eventos del repositorio (así el contrato de eventos es el real, no uno inventado).
 *
 * Es **preparación**, no un paso del tutorial: la ventana de «sin mutaciones» de cada paso empieza
 * después. Sirve para que el paginador exista y el paso que lo resalta se pueda ejecutar de verdad.
 */
async function uploadWideSource(page) {
  const fixture = JSON.parse(
    readFileSync(path.join(ROOT, 'fixtures/policy/events-sni.json'), 'utf8'),
  );
  const base = fixture.events[0];
  const events = Array.from({ length: WIDE_EVENTS }, (_, index) => ({
    ...base,
    event_id: `tour-paginado-${String(index + 1).padStart(3, '0')}`,
    orig_p: 50000 + index,
    ts: base.ts + index,
  }));
  writeFileSync(
    WIDE_FIXTURE,
    `${JSON.stringify({ synthetic: 'T05: fuente de más de una página', events }, null, 2)}\n`,
  );
  await page.setInputFiles('[data-testid="upload-events"]', WIDE_FIXTURE);
  // La fuente recién cargada tiene que quedar seleccionada: el combobox no guarda el valor en el
  // disparador, así que se sondea su opción marcada hasta que es la nueva (60 s, como antes).
  let source = '';
  for (let attempt = 0; attempt < 120; attempt += 1) {
    await page.waitForTimeout(500);
    const value = await selectedValue(page, 'src-id');
    if (value !== null && value.startsWith('upload')) {
      source = value;
      break;
    }
  }
  if (source === '') throw new Error('la fuente cargada no quedó seleccionada en `src-id`');
  await page.waitForSelector('[data-tour-id="events-pagination"]', { timeout: 60000 });
  await settle(page);
  return source;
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
      // Cada botón de la tarjeta, con su caja: las acciones tienen que quedar dentro de la tarjeta
      // y del viewport aunque el hueco disponible obligue a recortar el texto.
      buttons:
        card === null
          ? []
          : Array.from(card.querySelectorAll('button')).map((node) => ({
              text: (node.textContent ?? '').trim(),
              disabled: node.disabled,
              rect: box(node),
              visible:
                node.getClientRects().length > 0 &&
                getComputedStyle(node).visibility !== 'hidden' &&
                Number(getComputedStyle(node).opacity) > 0,
            })),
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

  // Las acciones del paso (Cerrar / Anterior / Siguiente) tienen que estar dentro de la tarjeta y
  // del viewport en todos los pasos: una tarjeta recortada sin botones visibles es un callejón.
  const buttons = facts.buttons ?? [];
  add(
    'acciones presentes',
    buttons.length >= 2,
    `${buttons.length} botones: ${buttons.map((button) => button.text).join(' / ')}`,
  );
  const outsideCard = buttons.filter(
    (button) =>
      button.rect.width <= 0 ||
      button.rect.height <= 0 ||
      button.rect.top < facts.card.top - 0.5 ||
      button.rect.bottom > facts.card.bottom + 0.5 ||
      button.rect.left < facts.card.left - 0.5 ||
      button.rect.right > facts.card.right + 0.5,
  );
  add(
    'acciones dentro de la tarjeta',
    outsideCard.length === 0,
    outsideCard.length === 0
      ? 'todas dentro'
      : outsideCard.map((button) => `${button.text} ${JSON.stringify(button.rect)}`).join(' · ') +
          ` · tarjeta ${JSON.stringify(facts.card)}`,
  );
  const outsideViewport = buttons.filter(
    (button) =>
      button.rect.left < -0.5 ||
      button.rect.top < -0.5 ||
      button.rect.right > viewport.width + 0.5 ||
      button.rect.bottom > viewport.height + 0.5,
  );
  add(
    'acciones dentro del viewport',
    outsideViewport.length === 0,
    outsideViewport.length === 0
      ? 'todas dentro'
      : outsideViewport.map((button) => button.text).join(' / '),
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
  const requests = [];
  page.on('request', (request) => {
    requests.push(`${request.method()} ${request.url()}`);
    if (MUTATING_METHODS.has(request.method()))
      mutations.push(`${request.method()} ${request.url()}`);
  });

  const first = tour.steps[0];
  await openRoute(page, base, first.view === 'reglas' ? '/reglas' : '/');
  if (options.wideSourceId !== null && first.view === 'trafico') {
    // Estado de más de una página: el paginador solo existe con más de 25 eventos y ninguna fuente
    // publicada los tiene, así que el arnés carga una (por la zona de arrastre, como el operador)
    // **antes** de empezar. Es preparación, no un paso: la ventana de cada paso se abre después.
    await pickOption(page, 'src-id', options.wideSourceId);
    await page.waitForSelector('[data-tour-id="events-pagination"]', { timeout: 45000 });
    await settle(page);
  }

  // Prueba del alcance de los pasos condicionales: qué objetivos dependientes de estado **no**
  // existen antes de empezar. El motor tiene que llegar a ellos con su acción segura.
  const reachTargets = [
    ...new Set(
      tour.steps
        .filter((step) => (step.act ?? []).length > 0 && step.target !== null)
        .map((step) => step.target),
    ),
  ];
  const absentBefore = await page.evaluate(
    (list) => list.map((id) => document.querySelectorAll(`[data-tour-id="${id}"]`).length),
    reachTargets,
  );

  // Control negativo 1: el anclaje del primer paso no existe (se renombra en esta sesión del
  // navegador, sin tocar el repositorio). El motor tiene que declararlo y el arnés fallar.
  if (options.negative === 'missing-anchor' && options.negativeStep === first.id) {
    await page.evaluate((selector) => {
      const node = document.querySelector(`[data-tour-id="${selector}"]`);
      if (node !== null) node.setAttribute('data-tour-id', 'tour-anchor-renamed-by-harness');
    }, first.target);
  }

  // La ventana de la mutación se abre **antes** de arrancar el recorrido: navegar a la vista,
  // cambiar de pestaña y resolver el anclaje son parte del paso.
  let mark = mutations.length;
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
    const facts = await readStep(page, step.target);

    // Control negativo 2: se empuja la tarjeta fuera del viewport para comprobar que el arnés lo ve.
    if (options.negative === 'clipped-card' && options.negativeStep === step.id) {
      await page.evaluate(() => {
        const card = document.querySelector('[data-tour-card]');
        if (card !== null) card.style.top = '1600px';
      });
      await page.waitForTimeout(120);
    }

    // Control negativo 3: una mutación de red provocada dentro de la ventana del paso tiene que
    // hacer fallar el arnés (prueba de que la ventana se mide de verdad, no solo la foto final).
    if (options.negative === 'mutation' && options.negativeStep === step.id) {
      await page.evaluate(() =>
        fetch('/api/v1/system/health', { method: 'POST' }).catch(() => undefined),
      );
      await page.waitForTimeout(200);
    }

    const measured =
      options.negative === 'clipped-card' && options.negativeStep === step.id
        ? await readStep(page, step.target)
        : facts;
    const { issues, checks } = assessStep(step, measured);
    // Capturas representativas: la del primer paso de cada recorrido muestra el estado típico de
    // la tarjeta y el objetivo; el resto de pasos se acredita con sus asertos. Cualquier fallo deja
    // su propia captura, que es la que hay que mirar cuando algo se rompe.
    let screenshot = null;
    if (issues.length > 0) {
      screenshot = await capture(
        page,
        path.join(options.evidence, 'errors', `${tour.id}-${step.id}.png`),
      );
    } else if (index === 0) {
      screenshot = await capture(page, path.join(options.evidence, 'shots', `${tour.id}.png`));
    }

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
      networkMutations: mutations.slice(mark),
      windowRequests: requests.slice(mark).length,
      targetLabel: measured.targetLabel,
      targetTag: measured.targetTag,
      cardText: measured.cardText,
    });
    for (const issue of issues) problems.push(`${tour.id}/${step.id}: ${issue}`);
    if (issues.length > 0) result.ok = false;

    // Sin mutaciones de red durante el paso —incluida la navegación que hizo el motor para
    // llegar a él—: el tutorial explica, no escribe.
    const stepMutations = mutations.slice(mark);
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
      mark = mutations.length;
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

  // Prueba del alcance: los objetivos que el paso consigue con su acción segura no existían antes
  // de empezar (nadie había inspeccionado un evento) y existen al terminar. Un objetivo que ya
  // estaba presente —el arnés sube una fuente ancha, así que el paginador existe de entrada— no
  // necesita la acción: lo que se exige es que el recorrido lo tenga delante al señalararlo.
  if (reachTargets.length > 0) {
    const presentAfter = await page.evaluate(
      (list) => list.map((id) => document.querySelectorAll(`[data-tour-id="${id}"]`).length),
      reachTargets,
    );
    const checks = reachTargets.map((id, position) => ({
      change: `alcance automático de «${id}»`,
      ok: presentAfter[position] >= 1,
      detail:
        absentBefore[position] === 0
          ? `antes ${absentBefore[position]} · después ${presentAfter[position]}`
          : `ya presente antes del paso (${absentBefore[position]}) · después ${presentAfter[position]}`,
    }));
    result.interactions.push({
      kind: 'alcance-condicional',
      checks,
      ok: checks.every((check) => check.ok),
    });
    for (const check of checks) {
      if (!check.ok) {
        problems.push(`${tour.id} (alcance): ${check.change} — ${check.detail}`);
        result.ok = false;
      }
    }
  }

  tourResults.push(result);
  return result;
}

function reportMarkdown(meta, negative, offer) {
  const lines = [];
  lines.push('# T05 · evidencia por paso en Chromium');
  lines.push('');
  lines.push(`- Árbol: \`${meta.sha}\` · navegador: ${meta.browser}`);
  lines.push(
    `- Viewport base: ${VIEWPORT.width}×${VIEWPORT.height} · resize a ${NARROW.width}×${NARROW.height}`,
  );
  lines.push(`- Recorridos: ${tourResults.length} · pasos ejecutados: ${stepResults.length}`);
  lines.push(
    `- Capturas: ${stepResults.filter((step) => step.screenshot !== null).length} representativas/de error` +
      (offer === null ? '' : ' + el ofrecimiento de primer acceso'),
  );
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
        } | ${step.screenshot === null ? '—' : `\`${path.relative(meta.evidence, step.screenshot)}\``} |`,
      );
    }
  }
  if (offer !== null) {
    lines.push('');
    lines.push('## Ofrecimiento de primer acceso (`tour_runtime.js:376-405`)');
    lines.push('');
    for (const check of offer.checks) {
      lines.push(`- ${check.ok ? 'ok' : '**FALLA**'} · \`${check.check}\` · ${check.detail}`);
    }
    lines.push('');
    lines.push(`Captura: \`${path.relative(meta.evidence, offer.screenshot)}\``);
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

/**
 * Ofrecimiento de primer acceso (`tour_runtime.js:376-405`): la tarjeta aparece sola una vez, no
 * arranca ningún recorrido, se descarta y no vuelve tras recargar. Se comprueba con el almacén
 * vacío, que es el único estado en el que el original ofrecía algo.
 */
async function checkFirstAccessOffer(page, base, evidence) {
  const checks = [];
  const issues = [];
  const add = (check, ok, detail) => {
    checks.push({ check, ok, detail });
    if (!ok) issues.push(`${check}: ${detail}`);
  };
  const mutations = [];
  const watch = (request) => {
    if (MUTATING_METHODS.has(request.method()))
      mutations.push(`${request.method()} ${request.url()}`);
  };

  // Primer acceso sobre el almacén vacío: hace falta un documento del origen antes de limpiarlo.
  await openRoute(page, base, '/');
  await page.evaluate(() => window.localStorage.clear());
  await openRoute(page, base, '/');
  await page.waitForSelector('[data-testid="tour-offer"]', { state: 'visible', timeout: 15000 });
  const facts = await page.evaluate(() => {
    const node = document.querySelector('[data-testid="tour-offer"]');
    const rect = node.getBoundingClientRect();
    const stored = JSON.parse(window.localStorage.getItem('aigate.tours.v2') ?? '{}');
    return {
      role: node.getAttribute('role'),
      label: node.getAttribute('aria-label'),
      text: node.textContent ?? '',
      box: { top: rect.top, left: rect.left, right: rect.right, bottom: rect.bottom },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      buttons: Array.from(node.querySelectorAll('button')).map((button) =>
        (button.textContent ?? '').trim(),
      ),
      running: document.querySelector('[data-tour-card]') !== null,
      stored: stored.tours ?? {},
    };
  });

  add(
    'tarjeta de primer acceso',
    facts.role === 'dialog' && (facts.label ?? '').includes('Primera vez'),
    `${facts.role} · «${facts.label}»`,
  );
  add(
    'acciones del ofrecimiento',
    facts.buttons.length === 2 &&
      facts.buttons[0] === 'Empezar tutorial' &&
      facts.buttons[1] === 'Ahora no',
    facts.buttons.join(' / '),
  );
  add(
    'ofrecimiento dentro del viewport',
    facts.box.top >= 0 &&
      facts.box.left >= 0 &&
      facts.box.right <= facts.viewport.width &&
      facts.box.bottom <= facts.viewport.height,
    `${JSON.stringify(facts.box)} · viewport ${facts.viewport.width}×${facts.viewport.height}`,
  );
  add('no arranca nada solo', facts.running === false, `tarjeta del paso: ${facts.running}`);
  add(
    'marca `offered` guardada al pintar',
    facts.stored.intro?.offered === true,
    JSON.stringify(facts.stored.intro ?? null),
  );
  const screenshot = await capture(page, path.join(evidence, 'shots', 'first-access-offer.png'));

  // La ventana de «sin mutaciones» empieza con la tarjeta ya pintada: la carga de la consola hace
  // su POST de MONITOR (lectura de estado) y eso no es un efecto del ofrecimiento ni del descarte.
  page.on('request', watch);
  await page.locator('[data-testid="tour-offer-dismiss"]').click();
  await page.waitForSelector('[data-testid="tour-offer"]', { state: 'detached', timeout: 15000 });
  const dismissed = await page.evaluate(
    () =>
      document.querySelector('[data-tour-card]') === null &&
      document.querySelector('[data-testid="tour-offer"]') === null,
  );
  add(
    'descartar cierra sin empezar el recorrido',
    dismissed,
    'sin tarjeta de ofrecimiento ni de paso',
  );

  add('descartar no muta nada', mutations.length === 0, mutations.join(', ') || 'ninguna');
  page.off('request', watch);

  // Recarga: la introducción ya quedó ofrecida, así que no se repite. Lo que sí toca —y es el orden
  // secuencial del baseline— es el tutorial de la sección de la vista.
  await openRoute(page, base, '/');
  await page.waitForTimeout(1400);
  const afterReload = await page.evaluate(() => {
    const node = document.querySelector('[data-testid="tour-offer"]');
    const stored = JSON.parse(window.localStorage.getItem('aigate.tours.v2') ?? '{}');
    return {
      label: node === null ? null : node.getAttribute('aria-label'),
      intro: stored.tours?.intro ?? null,
      section: stored.tours?.['seccion-trafico'] ?? null,
    };
  });
  add(
    'la introducción no se repite tras recargar',
    afterReload.label === null ? true : !afterReload.label.includes('Primera vez'),
    `tarjeta tras recargar: «${afterReload.label}» · intro ${JSON.stringify(afterReload.intro)}`,
  );
  add(
    'después de la introducción se ofrece la sección (secuencial)',
    afterReload.intro?.offered === true &&
      afterReload.label === 'Tutorial de Vista Tráfico' &&
      afterReload.section?.offered === true,
    `«${afterReload.label}» · sección ${JSON.stringify(afterReload.section)}`,
  );
  return { checks, issues, screenshot };
}

/**
 * Marca todos los recorridos como ofrecidos antes de recorrerlos: los pasos se recorren desde el
 * centro de ayuda y una tarjeta de ofrecimiento taparía el objetivo de turno. Es preparación, no un
 * paso: el ofrecimiento ya se comprobó por separado.
 */
async function seedOffersSeen(page, catalog) {
  await page.evaluate(
    ({ content, tours }) => {
      const entries = Object.fromEntries(
        tours.map((id) => [id, { status: 'skipped', step: 0, offered: true }]),
      );
      window.localStorage.setItem(
        'aigate.tours.v2',
        JSON.stringify({ schema: 2, content, tours: entries }),
      );
    },
    { content: catalog.version, tours: catalog.tours.map((tour) => tour.id) },
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const catalog = await loadCatalog();
  const only = args.only === null ? null : new Set(args.only);
  const negative = args.negative;
  const negativeStep = args.negativeStep ?? 't-hero';
  // Control negativo del objetivo ficticio: el contenido declara un anclaje que el DOM no tiene.
  const runCatalog =
    negative === 'fictitious-target' ? withFictitiousTarget(catalog, negativeStep) : catalog;
  const tours = runCatalog.tours.filter((tour) => only === null || only.has(tour.id));

  buildIfNeeded();
  const storeDigest = prepareState(STATE_DIR);
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const api = startApi({ port, stateDir: STATE_DIR });
  const evidence = args.evidence;
  rmSync(path.join(evidence, 'steps'), { recursive: true, force: true });
  rmSync(path.join(evidence, 'shots'), { recursive: true, force: true });
  rmSync(path.join(evidence, 'errors'), { recursive: true, force: true });
  mkdirSync(evidence, { recursive: true });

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

    // Primer acceso: solo en la pasada normal (los controles negativos son de un aserto concreto).
    let offer = null;
    if (negative === null) {
      log('ofrecimiento de primer acceso');
      offer = await checkFirstAccessOffer(page, base, evidence);
      for (const issue of offer.issues) problems.push(`primer acceso: ${issue}`);
      await seedOffersSeen(page, catalog);
    }

    // Una fuente de más de una página: el paginador (`events-pagination`) solo existe así y el
    // catálogo tiene un paso que lo resalta. Se sube por la zona de arrastre, como el operador.
    let wideSourceId = null;
    if (tours.some((tour) => tour.steps.some((step) => step.target === 'events-pagination'))) {
      await openRoute(page, base, '/');
      wideSourceId = await uploadWideSource(page);
      log(`fuente de ${WIDE_EVENTS} eventos cargada: ${wideSourceId}`);
    }

    for (const tour of tours) {
      log(`recorrido ${tour.id} (${tour.steps.length} pasos)`);
      const result = await runTour(page, base, tour, {
        evidence,
        negative,
        negativeStep,
        wideSourceId,
      });
      stepResults.push(...result.steps);
      if (pageErrors.length > 0) {
        problems.push(`${tour.id}: errores de página ${pageErrors.join(' | ')}`);
        pageErrors.length = 0;
      }
    }

    const sha = process.env.AIGATE_SHA ?? gitSha();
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
          offer,
          totals: {
            tours: tourResults.length,
            steps: stepResults.length,
            problems: problems.length,
            checks: stepResults.reduce((sum, step) => sum + step.checks.length, 0),
            captures: stepResults.filter((step) => step.screenshot !== null).length,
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
      reportMarkdown({ sha, browser: browser.version(), evidence }, negative, offer),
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
