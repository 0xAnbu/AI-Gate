#!/usr/bin/env node
/**
 * Evidencia en navegador real de Reglas, borradores y revisiones (`browser` de T08).
 *
 *   node e2e/reglas.mjs [--evidence-dir DIR] [--only id,id] [--negative <control>]
 *
 * Qué hace, con código de salida real:
 *  1. arranca el stack **real** (`python -m aigate.api` sirviendo `frontend/dist`) sobre una copia
 *     del almacén demo —sin dobles de la API— y habla con él por el contrato (`/api/v1`), que es la
 *     única fuente de verdad de lo que se compara;
 *  2. recorre los escenarios de T08 en Chromium y compara lo que la vista **pinta** con lo que el
 *     servidor **devuelve**: el recuento de reglas y la versión del borrador, el valor de cada
 *     tarjeta, los tipos y acciones que publica `/rules/schema`, el resultado del alta, la
 *     validación por campo, el reconocimiento de una regla sin selectores, la edición en su sitio,
 *     el borrado con confirmación, el conflicto 409, el guardado/comparación/restauración de
 *     revisiones, el historial y la recarga de la página;
 *  3. falla si falta una sección, un rótulo o un valor, si un recuento no es el del servidor, si la
 *     vista ofrece un valor que el servidor no publicó o si un escenario emite una mutación no
 *     declarada;
 *  4. guarda una captura por escenario en `<evidencia>/<escenario>.png` y escribe
 *     `reglas-report.json` / `reglas-report.md`;
 *  5. con `--negative` ejecuta un control negativo que **tiene** que salir con 1, para demostrar que
 *     los asertos no son decorativos: `count` (da por bueno un recuento calculado en cliente) o
 *     `ack` (da por bueno un alta sin el reconocimiento que el servidor exige).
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

const DEFAULT_EVIDENCE = '/home/kali/Development/.aigate-evidence/T08/browser';
const STATE_DIR = '/tmp/aigate-t08-reglas';
const VIEWPORT = { width: 1440, height: 900 };
/** Techo de peticiones por escenario: un bucle de lecturas es un defecto, no tráfico normal. */
const REQUESTS_PER_SCENARIO = 160;
/** Escrituras que el contrato declara como lectura (validación y evaluación no tocan el almacén). */
const READ_POSTS = new Set(['/api/v1/rules/validate', '/api/v1/traffic/monitor']);
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** Los siete selectores del baseline, con su rótulo exacto (`rules.SELECTOR_HELP`). */
const SELECTOR_LABELS = [
  ['ed-dst-net', 'Destino IP/CIDR'],
  ['ed-dst-port', 'Puertos de destino'],
  ['ed-protocol', 'Protocolo'],
  ['ed-direction', 'Dirección'],
  ['ed-domain', 'Dominio (SNI o HTTP Host)'],
  ['ed-category', 'Categoría'],
  ['ed-ml', 'Umbral ML de la regla (score ≥)'],
];
/** Orden de campos del formulario del baseline (sin los selectores, que van en su rejilla). */
const EDITOR_ORDER = [
  'ed-kind',
  'ed-id',
  'ed-action',
  'ed-scope-other',
  'ed-priority',
  'ed-enabled',
  'ed-reason',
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
      const error = new Error(
        `POST ${p} respondió ${response.status} (${payload?.error?.code}): ${JSON.stringify(payload?.error?.fields ?? payload?.error?.message ?? '')}`,
      );
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    return payload;
  }

  const post = (p, body) =>
    send(p, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  return {
    session,
    get,
    post,
    draft: () => get('/rules/draft'),
    schema: () => get('/rules/schema'),
    revisions: () => get('/revisions'),
    diff: (oldRef, newRef) =>
      get(`/revisions/diff?old=${encodeURIComponent(oldRef)}&new=${encodeURIComponent(newRef)}`),
    create: (rule, version, ack = false) =>
      post(
        `/rules?expected_version=${version}${ack ? '&acknowledge_empty_selector=true' : ''}`,
        rule,
      ),
    remove: (id, version) => send(`/rules/${id}?expected_version=${version}`, { method: 'DELETE' }),
  };
}

/** Una regla mínima, con los selectores que declare el escenario. */
function ruleOf(id, kind, action, match, reason = `regla del arnés ${id}`) {
  return {
    id,
    kind,
    action,
    scope: 'agent:lab-demo',
    priority: 100,
    enabled: true,
    reason,
    match,
  };
}

// --- lectura de la vista ----------------------------------------------------------------------

async function draftChips(page) {
  const chips = await page.locator('[data-tour-id="rules-chips"]').innerText();
  return squash(chips);
}

async function metrics(page) {
  return page.$$eval('[data-tour-id="rules-metrics"] article', (cards) =>
    cards.map((card) => ({
      label: card.querySelector('div span')?.textContent?.trim() ?? '',
      value: card.querySelector('.textcloth')?.textContent?.trim() ?? '',
    })),
  );
}

async function ruleRows(page) {
  return page.$$eval('[data-testid="rules-table"] tbody tr', (rows) =>
    rows.map((row) => row.innerText.replace(/\s+/g, ' ').trim()),
  );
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
 * Acciones que el editor ofrece para un tipo.
 *
 * Con una sola acción posible el baseline pinta el valor fijo y deshabilita el campo; con varias,
 * un combobox. En los dos casos lo que se compara es lo que publica `/rules/schema`.
 */
async function checkActions(page, checks, kind, allowed) {
  const field = page.getByTestId('ed-action');
  const tag = await field.evaluate((element) => element.tagName.toLowerCase());
  let options;
  if (tag === 'input') {
    // Acción única: el campo es un `text_input` deshabilitado que muestra el valor fijo.
    options = [await field.inputValue()];
  } else {
    // Las opciones de un combobox solo existen mientras está desplegado: se abre, se leen los
    // `data-value` de su propia lista y se cierra con Escape (el disparador recupera el foco).
    await field.click();
    options = await field.evaluate((element) =>
      Array.from(element.parentElement?.querySelectorAll('[role="option"]') ?? []).map(
        (option) => option.dataset.value ?? '',
      ),
    );
    await page.keyboard.press('Escape');
    await field.locator('xpath=..').getByRole('listbox').waitFor({ state: 'detached' });
  }
  check(
    checks,
    JSON.stringify(options) === JSON.stringify(allowed),
    `el tipo ${kind} ofrece exactamente sus acciones`,
    `${options} ≠ ${allowed}`,
  );
}

async function openEditor(page, { type = null } = {}) {
  await page.getByTestId('new-rule').click();
  const dialog = page.getByRole('dialog', { name: 'Regla del borrador' });
  await dialog.waitFor({ state: 'visible' });
  if (type !== null) await pickOption(page, 'ed-kind', type);
  return dialog;
}

async function fillEditor(page, fields) {
  for (const [testId, value] of Object.entries(fields)) {
    const field = page.getByTestId(testId);
    const tag = await field.evaluate((element) => element.tagName.toLowerCase());
    // Los selectores de una opción son un combobox (disparador `button`); el resto, campos de texto.
    if (tag === 'button') await pickOption(page, testId, value);
    else await field.fill(value);
  }
}

/** Elige una opción de un selector múltiple (`role="option"` dentro de su listbox). */
async function multiSelect(page, testId, value) {
  await page.getByTestId(testId).click();
  const listbox = page.getByRole('listbox', {
    name: { 'ed-protocol': 'Protocolo', 'ed-direction': 'Dirección', 'ed-category': 'Categoría' }[
      testId
    ],
  });
  await listbox.getByRole('option', { name: value, exact: true }).click();
  // El multiselect cierra al pulsar fuera de su caja: se pulsa el título del diálogo.
  await page.getByRole('heading', { name: 'Regla del borrador' }).click();
}

/** Envía el editor y espera a que se cierre; si no, dice el error que el servidor publicó. */
async function submitAndWait(page, dialog) {
  await page.getByTestId('ed-submit').click();
  try {
    await dialog.waitFor({ state: 'detached', timeout: 15000 });
  } catch {
    const alerts = await page
      .getByTestId('rule-editor')
      .locator('[role="alert"]')
      .allInnerTexts()
      .catch(() => []);
    throw new Error(`el editor no se cerró tras enviar: ${alerts.join(' | ')}`);
  }
}

async function submitEditor(page) {
  await page.getByTestId('ed-submit').click();
}

// --- escenarios -------------------------------------------------------------------------------

function scenarios(api) {
  const created = { ids: [] };

  return [
    {
      id: 'borrador-carga',
      label: 'La vista publica el borrador que el almacén tiene',
      allowed: [],
      reads: true,
      async run(page, _base, checks) {
        const draft = await api.draft();
        await page.goto(`${_base}/reglas`);
        await page.getByTestId('rules-table').waitFor({ state: 'visible' });
        await settle(page);

        const chips = await draftChips(page);
        check(
          checks,
          chips.includes(`BORRADOR v${draft.version}`),
          'el chip publica la versión del borrador',
          chips,
        );
        check(
          checks,
          chips.includes(`HEAD ${draft.head ?? '—'}`),
          'el chip publica el HEAD guardado',
          chips,
        );

        const cards = await metrics(page);
        const total = draft.rules.length;
        const enabled = draft.rules.filter((rule) => rule.enabled).length;
        check(
          checks,
          cards.length === 3,
          'la tira de métricas tiene tres tarjetas',
          `${cards.length}`,
        );
        check(
          checks,
          cards[0]?.value === `${enabled}/${total}`,
          'la tarjeta de reglas cuenta las del servidor',
          `${cards[0]?.value} ≠ ${enabled}/${total}`,
        );
        check(
          checks,
          cards[1]?.value === (draft.head ?? '—'),
          'la tarjeta de revisión guardada es el HEAD del servidor',
          `${cards[1]?.value} ≠ ${draft.head}`,
        );

        const rows = await ruleRows(page);
        check(
          checks,
          rows.length === total,
          'la tabla lista todas las reglas del borrador',
          `${rows.length} ≠ ${total}`,
        );
        for (const rule of draft.rules) {
          check(
            checks,
            rows.some((row) => row.includes(rule.id)),
            `la fila de ${rule.id} está en la tabla`,
          );
        }
        facts.draft = { version: draft.version, head: draft.head, rules: total, enabled };
        facts.metrics = cards;
      },
    },
    {
      id: 'alta-blacklist-dominio',
      label: 'Alta de una blacklist con destino IP/CIDR',
      allowed: ['/api/v1/rules'],
      async run(page, base, checks) {
        const before = await api.draft();
        await page.goto(`${base}/reglas`);
        await page.getByTestId('rules-table').waitFor({ state: 'visible' });
        await settle(page);

        await openEditor(page, { type: 'blacklist' });
        // El rostro del formulario es el del baseline: orden de campos y siete selectores.
        for (const testId of EDITOR_ORDER)
          await page.getByTestId(testId).waitFor({ state: 'visible' });
        const order = await page.$$eval('[data-testid="rule-form"] [data-testid]', (nodes) =>
          nodes.map((node) => node.getAttribute('data-testid')),
        );
        const positions = EDITOR_ORDER.map((testId) => order.indexOf(testId));
        check(
          checks,
          positions.every((position, index) => index === 0 || position > positions[index - 1]),
          'el orden de campos es el del baseline',
          JSON.stringify(order.slice(0, 14)),
        );
        const schema = await api.schema();
        await checkActions(page, checks, 'blacklist', schema.allowed_actions.blacklist);

        await fillEditor(page, {
          'ed-id': 'arnes-blk-dominio',
          'ed-reason': 'blacklist del arnés con destino IP/CIDR',
          'ed-dst-net': '198.51.100.23',
        });
        await submitEditor(page);
        await page
          .getByRole('dialog', { name: 'Regla del borrador' })
          .waitFor({ state: 'detached' });
        await settle(page);

        const after = await api.draft();
        const rule = after.rules.find((candidate) => candidate.id === 'arnes-blk-dominio');
        check(checks, rule !== undefined, 'el servidor guardó la regla nueva');
        check(
          checks,
          after.version === before.version + 1,
          'una sola versión más en el borrador',
          `${before.version}→${after.version}`,
        );
        check(checks, after.head === before.head, 'el alta no mueve el HEAD', `${after.head}`);
        check(
          checks,
          JSON.stringify(rule?.match) === JSON.stringify({ dst_net: ['198.51.100.23/32'] }),
          'el selector se guarda tal como lo normaliza el dominio',
          JSON.stringify(rule?.match),
        );
        const rows = await ruleRows(page);
        check(
          checks,
          rows.some((row) => row.includes('arnes-blk-dominio')),
          'la tabla publica la regla nueva tras releer',
        );
        const notice = squash(
          await page
            .getByRole('status')
            .first()
            .innerText()
            .catch(() => ''),
        );
        check(
          checks,
          notice.includes('Regla guardada en el borrador'),
          'el aviso declara que no hay efecto de red',
          notice,
        );
        created.ids.push('arnes-blk-dominio');
        facts.alta = { version: after.version, match: rule?.match ?? null };
      },
    },
    {
      id: 'alta-cada-tipo',
      label: 'Los cuatro tipos del baseline entran con su acción permitida',
      allowed: ['/api/v1/rules'],
      async run(page, base, checks) {
        const schema = await api.schema();
        await page.goto(`${base}/reglas`);
        await page.getByTestId('rules-table').waitFor({ state: 'visible' });
        await settle(page);

        for (const kind of schema.kinds) {
          const allowed = schema.allowed_actions[kind];
          const draft = await api.draft();
          const dialog = await openEditor(page, { type: kind });
          await checkActions(page, checks, kind, allowed);
          const id = `arnes-tipo-${kind}`;
          const values = { 'ed-id': id, 'ed-reason': `alta del tipo ${kind}` };
          if (kind === 'ml') {
            await page.getByTestId('ed-ml').fill('0.75');
            check(
              checks,
              (await page.getByTestId('ed-ml').inputValue()) === '0.75',
              'el umbral ML del editor acepta el valor tecleado',
            );
          }
          // Un umbral ML no cuenta como selector para el alcance: la regla necesita además una
          // dimensión (o el reconocimiento explícito, que aquí no se marca).
          else values['ed-dst-net'] = '203.0.113.10';
          if (kind === 'ml') values['ed-domain'] = 'scores.example.test';
          await fillEditor(page, values);
          await submitAndWait(page, dialog);
          await settle(page);
          const after = await api.draft();
          const rule = after.rules.find((candidate) => candidate.id === id);
          check(checks, rule !== undefined, `el servidor guardó la regla de tipo ${kind}`);
          check(
            checks,
            allowed.includes(rule?.action ?? ''),
            `la acción guardada de ${kind} es una de las permitidas`,
            rule?.action,
          );
          check(
            checks,
            after.version === draft.version + 1,
            `el alta de ${kind} sube una versión`,
            `${draft.version}→${after.version}`,
          );
          created.ids.push(id);
        }
        facts.tipos = schema.kinds;
      },
    },
    {
      id: 'siete-selectores',
      label: 'Los siete selectores, con la semántica del baseline',
      allowed: ['/api/v1/rules'],
      async run(page, base, checks) {
        const schema = await api.schema();
        await page.goto(`${base}/reglas`);
        await page.getByTestId('rules-table').waitFor({ state: 'visible' });
        await settle(page);

        const dialog = await openEditor(page, { type: 'ml' });
        // Los siete aparecen con su rótulo (el umbral ML solo existe para reglas ML).
        for (const [testId, label] of SELECTOR_LABELS) {
          const field = page.getByTestId(testId);
          await field.waitFor({ state: 'visible' });
          const described = squash(
            await field.evaluate(
              (element) => element.parentElement?.parentElement?.textContent ?? '',
            ),
          );
          check(
            checks,
            described.includes(label),
            `el selector ${testId} se rótula como el baseline`,
            described.slice(0, 90),
          );
        }
        await fillEditor(page, {
          'ed-id': 'arnes-siete-selectores',
          'ed-reason': 'regla ML con los siete selectores',
          'ed-dst-net': '192.0.2.0/24',
          'ed-dst-port': '443',
          'ed-domain': 'api.example.test',
          'ed-ml': '0.8',
        });
        await multiSelect(page, 'ed-protocol', schema.protocols[0]);
        await multiSelect(page, 'ed-direction', schema.directions[0]);
        await multiSelect(page, 'ed-category', schema.categories[0]);
        await submitAndWait(page, dialog);
        await settle(page);

        const after = await api.draft();
        const rule = after.rules.find((candidate) => candidate.id === 'arnes-siete-selectores');
        check(checks, rule !== undefined, 'el servidor guardó la regla con sus selectores');
        const dimensions = Object.keys(rule?.match ?? {}).sort();
        const expected = [
          'dst_net',
          'dst_port',
          'protocol',
          'direction',
          'domain',
          'category',
          'ml_score_min',
        ].sort();
        check(
          checks,
          JSON.stringify(dimensions) === JSON.stringify(expected),
          'las siete dimensiones viajan y se guardan',
          JSON.stringify(dimensions),
        );
        check(
          checks,
          JSON.stringify(rule?.match?.dst_net) === JSON.stringify(['192.0.2.0/24']),
          'la red CIDR se conserva tal cual',
          JSON.stringify(rule?.match?.dst_net),
        );
        check(
          checks,
          rule?.match?.ml_score_min === 0.8,
          'el umbral ML se guarda como número',
          JSON.stringify(rule?.match?.ml_score_min),
        );

        // Recarga y edición del umbral: lo que se lee del almacén vuelve al editor y se guarda.
        await page.reload();
        await page.getByTestId('rules-table').waitFor({ state: 'visible' });
        await settle(page);
        const rows = await ruleRows(page);
        check(
          checks,
          rows.some((row) => row.includes('arnes-siete-selectores')),
          'tras recargar, la regla ML sigue en el borrador',
        );
        await pickOption(page, 'r-selected', 'arnes-siete-selectores');
        await page.getByTestId('r-edit').click();
        const editor = page.getByRole('dialog', { name: 'Regla del borrador' });
        await editor.waitFor({ state: 'visible' });
        check(
          checks,
          (await page.getByTestId('ed-ml').inputValue()) === '0.8',
          'el umbral escalar se precarga al editar',
          await page.getByTestId('ed-ml').inputValue(),
        );
        await page.getByTestId('ed-ml').fill('0.9');
        await submitAndWait(page, editor);
        await settle(page);
        const edited = await api.draft();
        const updated = edited.rules.find((candidate) => candidate.id === 'arnes-siete-selectores');
        check(
          checks,
          updated?.match?.ml_score_min === 0.9,
          'editar el umbral lo persiste como número',
          JSON.stringify(updated?.match?.ml_score_min),
        );
        created.ids.push('arnes-siete-selectores');
        facts.selectores = updated?.match ?? null;
        facts.tipos_regla = Object.keys(updated?.match ?? {}).length;
      },
    },
    {
      id: 'validacion-campo',
      label: 'El error del dominio se pinta junto a su campo',
      allowed: ['/api/v1/rules'],
      async run(page, base, checks) {
        const before = await api.draft();
        await page.goto(`${base}/reglas`);
        await page.getByTestId('rules-table').waitFor({ state: 'visible' });
        await settle(page);

        const dialog = await openEditor(page, { type: 'blacklist' });
        await fillEditor(page, {
          'ed-id': 'arnes-puerto-malo',
          'ed-reason': 'puerto fuera de rango a propósito',
          'ed-dst-port': '70000',
        });
        await multiSelect(page, 'ed-protocol', 'tcp');
        await submitEditor(page);
        await dialog.getByRole('alert').first().waitFor({ state: 'visible' });
        const text = squash(await dialog.innerText());
        check(
          checks,
          text.includes('port_out_of_range'),
          'el código del dominio aparece en el editor',
          text.slice(0, 160),
        );
        const described = await page
          .getByTestId('ed-dst-port')
          .evaluate((element) => element.getAttribute('aria-describedby') ?? '');
        const message = squash(
          await page
            .locator(`#${described}`)
            .innerText()
            .catch(() => ''),
        );
        check(
          checks,
          message.includes('port_out_of_range'),
          'el mensaje cuelga del campo de puertos, no de un aviso general',
          `${described}: ${message}`,
        );
        const after = await api.draft();
        check(
          checks,
          after.version === before.version,
          'un rechazo no cambia el borrador',
          `${before.version}→${after.version}`,
        );
        check(
          checks,
          after.rules.every((rule) => rule.id !== 'arnes-puerto-malo'),
          'la regla inválida no entra en el borrador',
        );
        facts.validacion = { code: 'port_out_of_range', field: described };
      },
    },
    {
      id: 'sin-selectores-ack',
      label: 'Regla sin selectores: el servidor exige el reconocimiento y la UI lo ofrece',
      allowed: ['/api/v1/rules'],
      async run(page, base, checks) {
        const before = await api.draft();
        await page.goto(`${base}/reglas`);
        await page.getByTestId('rules-table').waitFor({ state: 'visible' });
        await settle(page);

        const dialog = await openEditor(page, { type: 'blacklist' });
        await fillEditor(page, {
          'ed-id': 'arnes-sin-selectores',
          'ed-reason': 'cubre todo el ámbito a propósito',
        });
        await submitEditor(page);
        await dialog.getByRole('alert').first().waitFor({ state: 'visible' });
        const text = squash(await dialog.innerText());
        check(
          checks,
          text.includes('no_selectors'),
          'el mensaje es el del servidor (no_selectors)',
          text.slice(0, 160),
        );
        const rejected = await api.draft();
        check(
          checks,
          rejected.rules.every((rule) => rule.id !== 'arnes-sin-selectores'),
          'sin reconocimiento la regla no entra',
        );
        const acknowledged = page.getByTestId('ed-ack');
        check(
          checks,
          (await acknowledged.isChecked()) === false,
          'el reconocimiento empieza sin marcar',
        );
        await acknowledged.check();
        await submitEditor(page);
        await dialog.waitFor({ state: 'detached' });
        await settle(page);
        const after = await api.draft();
        const rule = after.rules.find((candidate) => candidate.id === 'arnes-sin-selectores');
        check(checks, rule !== undefined, 'con reconocimiento la regla entra');
        check(
          checks,
          JSON.stringify(rule?.match) === '{}',
          'la regla guardada no declara selectores',
          JSON.stringify(rule?.match),
        );
        check(
          checks,
          after.version === before.version + 1,
          'el alta reconocida sube una versión',
          `${before.version}→${after.version}`,
        );
        created.ids.push('arnes-sin-selectores');
        facts.ack = { rejected_version: rejected.version, accepted_version: after.version };
      },
    },
    {
      id: 'edicion-en-su-sitio',
      label: 'Editar precarga la regla y la actualiza sin duplicarla',
      allowed: ['/api/v1/rules/'],
      async run(page, base, checks) {
        const seeded = await api.draft();
        await api.create(
          ruleOf(
            'arnes-edit-seed',
            'blacklist',
            'BLOCK',
            { dst_net: ['198.51.100.23/32'] },
            'blacklist del arnés con destino IP/CIDR',
          ),
          seeded.version,
        );
        await page.goto(`${base}/reglas`);
        await page.getByTestId('rules-table').waitFor({ state: 'visible' });
        await settle(page);
        const before = await api.draft();

        await pickOption(page, 'r-selected', 'arnes-edit-seed');
        await page.getByTestId('r-edit').click();
        const dialog = page.getByRole('dialog', { name: 'Regla del borrador' });
        await dialog.waitFor({ state: 'visible' });
        const idField = page.getByTestId('ed-id');
        check(
          checks,
          (await idField.inputValue()) === 'arnes-edit-seed',
          'el editor precarga el identificador',
        );
        check(
          checks,
          await idField.isDisabled(),
          'el identificador estable no se reescribe al editar',
        );
        const reason = await page.getByTestId('ed-reason').inputValue();
        check(
          checks,
          reason.includes('blacklist del arnés'),
          'el motivo del baseline se precarga',
          reason,
        );
        await fillEditor(page, { 'ed-reason': 'motivo corregido por el arnés' });
        await submitEditor(page);
        await dialog.waitFor({ state: 'detached' });
        await settle(page);

        const after = await api.draft();
        const matches = after.rules.filter((rule) => rule.id === 'arnes-edit-seed');
        check(checks, matches.length === 1, 'editar no duplica la regla', `${matches.length}`);
        check(
          checks,
          matches[0]?.reason === 'motivo corregido por el arnés',
          'el motivo nuevo es el guardado',
          matches[0]?.reason,
        );
        check(
          checks,
          after.rules.length === before.rules.length,
          'el número de reglas no cambia al editar',
          `${before.rules.length}→${after.rules.length}`,
        );
        check(
          checks,
          after.version === before.version + 1,
          'la edición sube una versión',
          `${before.version}→${after.version}`,
        );
      },
    },
    {
      id: 'conflicto-409',
      label: 'Un 409 conserva el cambio y solo se reaplica al confirmar',
      allowed: ['/api/v1/rules'],
      async run(page, base, checks) {
        await page.goto(`${base}/reglas`);
        await page.getByTestId('rules-table').waitFor({ state: 'visible' });
        await settle(page);
        const seen = await api.draft();

        // Otra sesión mueve el borrador después de que la vista lo haya leído.
        const other = await api.create(
          ruleOf('arnes-otra-sesion', 'blacklist', 'BLOCK', { dst_net: ['192.0.2.200/32'] }),
          seen.version,
        );
        check(
          checks,
          other.draft.version === seen.version + 1,
          'la otra sesión movió el borrador',
          `${other.draft.version}`,
        );

        await openEditor(page, { type: 'blacklist' });
        await fillEditor(page, {
          'ed-id': 'arnes-conflicto',
          'ed-reason': 'cambio que debe sobrevivir al conflicto',
          'ed-dst-net': '192.0.2.201',
        });
        await submitEditor(page);
        const conflict = page.getByTestId('conflict');
        await conflict.waitFor({ state: 'visible' });
        const text = squash(await conflict.innerText());
        check(
          checks,
          text.includes(`Viste la versión ${seen.version} del borrador`),
          'el diálogo nombra la versión vista',
          text.slice(0, 200),
        );
        check(
          checks,
          text.includes('Tu cambio (no aplicado)'),
          'el cambio del operador se conserva a la vista',
        );
        check(
          checks,
          text.includes('arnes-conflicto'),
          'el cambio conservado es el suyo',
          'arnes-conflicto',
        );
        const still = await api.draft();
        check(
          checks,
          still.rules.every((rule) => rule.id !== 'arnes-conflicto'),
          'nada se reaplicó antes de confirmar',
        );
        check(
          checks,
          still.version === other.draft.version,
          'el borrador no se tocó con el 409',
          `${still.version}`,
        );

        await page.getByTestId('conflict-apply').click();
        await conflict.waitFor({ state: 'detached' });
        await settle(page);
        const applied = await api.draft();
        check(
          checks,
          applied.rules.some((rule) => rule.id === 'arnes-conflicto'),
          'tras confirmar, el cambio se aplica sobre la versión vigente',
        );
        check(
          checks,
          applied.version === still.version + 1,
          'el reintento explícito sube una versión',
          `${still.version}→${applied.version}`,
        );
        created.ids.push('arnes-conflicto');
        facts.conflicto = {
          seen: seen.version,
          other: other.draft.version,
          applied: applied.version,
        };
      },
    },
    {
      id: 'habilitar-y-eliminar',
      label: 'Habilitar/deshabilitar y eliminar con confirmación',
      allowed: ['/api/v1/rules/'],
      async run(page, base, checks) {
        const seeded = await api.draft();
        await api.create(
          ruleOf('arnes-toggle-seed', 'blacklist', 'BLOCK', {}, 'cubre todo el ámbito a propósito'),
          seeded.version,
          true,
        );
        await page.goto(`${base}/reglas`);
        await page.getByTestId('rules-table').waitFor({ state: 'visible' });
        await settle(page);

        await pickOption(page, 'r-selected', 'arnes-toggle-seed');
        const before = await api.draft();
        await page.getByTestId('r-toggle').click();
        await settle(page);
        const toggled = await api.draft();
        const rule = toggled.rules.find((candidate) => candidate.id === 'arnes-toggle-seed');
        check(
          checks,
          rule?.enabled === false,
          'deshabilitar deja la regla sin cambiar su contenido',
          `${rule?.enabled}`,
        );
        check(
          checks,
          toggled.version === before.version + 1,
          'el cambio de estado sube una versión',
          `${before.version}→${toggled.version}`,
        );

        // Cancelar el borrado no muta nada.
        await page.getByTestId('r-delete').click();
        const dialog = page.getByTestId('delete-rule');
        await dialog.waitFor({ state: 'visible' });
        const text = squash(await dialog.innerText());
        check(
          checks,
          text.includes('Se quitará arnes-toggle-seed del borrador'),
          'la confirmación nombra la regla y la versión',
          text.slice(0, 160),
        );
        await dialog.getByRole('button', { name: 'Cancelar' }).click();
        await dialog.waitFor({ state: 'detached' });
        const cancelled = await api.draft();
        check(
          checks,
          cancelled.version === toggled.version,
          'cancelar no escribe nada',
          `${toggled.version}→${cancelled.version}`,
        );

        await page.getByTestId('r-delete').click();
        const confirm = page.getByTestId('delete-rule');
        await confirm.waitFor({ state: 'visible' });
        await confirm.getByTestId('del-confirm').click();
        await confirm.waitFor({ state: 'detached' });
        await settle(page);
        const removed = await api.draft();
        check(
          checks,
          removed.rules.every((candidate) => candidate.id !== 'arnes-toggle-seed'),
          'confirmar quita la regla del borrador',
        );
        check(
          checks,
          removed.version === cancelled.version + 1,
          'el borrado sube una versión',
          `${cancelled.version}→${removed.version}`,
        );
        facts.toggle_delete = {
          toggle: toggled.version,
          cancel: cancelled.version,
          delete: removed.version,
        };
      },
    },
    {
      id: 'revision-guardar-comparar-restaurar',
      label: 'Borrador → revisión → comparación → restauración',
      allowed: ['/api/v1/revisions', '/api/v1/rules'],
      async run(page, base, checks) {
        const before = await api.draft();
        await page.goto(`${base}/reglas`);
        await page.getByTestId('rules-table').waitFor({ state: 'visible' });
        await settle(page);

        const delta = await api.diff('head', 'draft');
        await page.getByTestId('save-rev').click();
        const dialog = page.getByTestId('save-revision');
        await dialog.waitFor({ state: 'visible' });
        const summary = squash(await dialog.innerText());
        const expected = `+${delta.added.length} · −${delta.removed.length} · ~${delta.changed.length}`;
        check(
          checks,
          summary.includes(expected),
          'el diálogo resume los cambios que calcula el servidor',
          `${expected} en ${summary.slice(0, 140)}`,
        );
        check(
          checks,
          summary.includes(before.base ?? 'vacía'),
          'el diálogo nombra la base del borrador',
          before.base ?? '',
        );
        await dialog.getByLabel('Mensaje de la revisión').fill('revisión del arnés T08');
        await dialog.getByTestId('save-confirm').click();
        await dialog.waitFor({ state: 'detached' });
        await settle(page);

        const saved = await api.draft();
        check(
          checks,
          saved.head !== before.head,
          'guardar publica una revisión nueva',
          `${before.head}→${saved.head}`,
        );
        const history = await api.revisions();
        const head = history.find((revision) => revision.id === saved.head);
        check(
          checks,
          head?.message === 'revisión del arnés T08',
          'la revisión guardada lleva el mensaje del operador',
          head?.message,
        );
        check(checks, head?.is_head === true, 'el historial marca la revisión como HEAD');

        // Historial: una fila por revisión del servidor, con HEAD visible.
        await page.getByRole('tab', { name: 'Historial' }).click();
        await page.getByTestId('history-table').waitFor({ state: 'visible' });
        await settle(page);
        const rows = await page.$$eval('[data-testid="history-table"] tbody tr', (nodes) =>
          nodes.map((node) => node.innerText.replace(/\s+/g, ' ').trim()),
        );
        check(
          checks,
          rows.length === history.length,
          'el historial lista todas las revisiones publicadas',
          `${rows.length} ≠ ${history.length}`,
        );
        check(
          checks,
          rows.some((row) => row.includes(saved.head) && row.includes('HEAD')),
          'la revisión HEAD se distingue en su fila',
          saved.head,
        );

        // Comparación con las dos referencias elegidas.
        await pickOption(page, 'd-old', before.head);
        await settle(page);
        const compared = await api.diff(before.head, 'draft');
        const expectedRows =
          compared.added.length + compared.removed.length + compared.changed.length;
        const diffTable = page.getByRole('table', { name: 'Diferencias entre revisiones' });
        await diffTable.waitFor({ state: 'visible' });
        const diffRows = await diffTable.locator('tbody tr').count();
        check(
          checks,
          diffRows === expectedRows,
          'la comparación lista exactamente las diferencias del servidor',
          `${diffRows} ≠ ${expectedRows}`,
        );
        for (const rule of compared.added) {
          check(
            checks,
            (await diffTable.innerText()).includes(rule.id),
            `la diferencia +${rule.id} aparece en la tabla`,
          );
        }

        // Restauración de la revisión anterior: publica una NUEVA con su contenido.
        await page.getByTestId('rs-open').last().click();
        const restore = page.getByTestId('restore-revision');
        await restore.waitFor({ state: 'visible' });
        await restore.getByTestId('rs-confirm').click();
        await restore.waitFor({ state: 'detached' });
        await settle(page);
        const restored = await api.draft();
        check(
          checks,
          restored.head !== saved.head,
          'restaurar publica otra revisión',
          `${saved.head}→${restored.head}`,
        );
        const after = await api.revisions();
        const latest = after.find((revision) => revision.id === restored.head);
        check(
          checks,
          latest?.restored_from !== null && latest?.restored_from !== undefined,
          'el historial registra de dónde se restauró',
          `${latest?.restored_from}`,
        );
        facts.revisiones = {
          before: before.head,
          saved: saved.head,
          restored: restored.head,
          restored_from: latest?.restored_from ?? null,
        };
      },
    },
    {
      id: 'recarga-estado-persistente',
      label: 'Recargar la página recupera el estado del almacén',
      allowed: [],
      reads: true,
      async run(page, base, checks) {
        const before = await api.draft();
        await page.goto(`${base}/reglas`);
        await page.getByTestId('rules-table').waitFor({ state: 'visible' });
        await settle(page);
        const rowsBefore = await ruleRows(page);

        await page.reload();
        await page.getByTestId('rules-table').waitFor({ state: 'visible' });
        await settle(page);
        const rowsAfter = await ruleRows(page);
        const chips = await draftChips(page);
        const draft = await api.draft();

        check(
          checks,
          rowsAfter.length === draft.rules.length,
          'tras recargar, la tabla coincide con el almacén',
          `${rowsAfter.length} ≠ ${draft.rules.length}`,
        );
        check(
          checks,
          JSON.stringify(rowsBefore) === JSON.stringify(rowsAfter),
          'recargar no pierde ni reordena reglas',
        );
        check(
          checks,
          chips.includes(`BORRADOR v${draft.version}`),
          'el chip publica la versión recuperada',
          chips,
        );
        check(
          checks,
          draft.version >= before.version,
          'la versión recuperada no retrocede',
          `${before.version}→${draft.version}`,
        );
        facts.recarga = { version: draft.version, rules: draft.rules.length };
      },
    },
  ];
}

// --- controles negativos ----------------------------------------------------------------------

/**
 * Los dos controles negativos mezclan una comprobación **falsa** en un escenario real: el arnés
 * tiene que salir con 1. Con `count` se acepta el recuento que la propia tabla se atribuye (valor
 * calculado en cliente) en vez del del servidor; con `ack` se da por bueno un alta sin el
 * reconocimiento que el servidor exige.
 */
const NEGATIVES = {
  /** Se acepta un recuento calculado por la propia tabla en vez del del servidor. */
  count: (list) => {
    const scenario = list.find((item) => item.id === 'borrador-carga');
    const original = scenario.run;
    scenario.run = async (page, base, checks, record) => {
      await original(page, base, checks, record);
      const rows = await ruleRows(page);
      check(
        checks,
        rows.length + 1 === rows.length,
        'recuento calculado en cliente',
        `${rows.length}`,
      );
    };
    return list;
  },
  /** Se da por bueno un alta sin el reconocimiento que el servidor exige. */
  ack: (list) => {
    const scenario = list.find((item) => item.id === 'sin-selectores-ack');
    const original = scenario.run;
    scenario.run = async (page, base, checks, record, api) => {
      await original(page, base, checks, record);
      const draft = await api.draft();
      check(
        checks,
        draft.rules.some((rule) => rule.id === 'arnes-toggle-seed-sin-ack'),
        'alta sin reconocimiento aceptada (falso)',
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
    ticket: 'T08',
    generated_at_utc: new Date().toISOString(),
    harness: 'frontend/e2e/reglas.mjs',
    negative_control: negative,
    browser: { name: 'chromium', headless: true },
    viewport: VIEWPORT,
    selector_labels: SELECTOR_LABELS,
    editor_order: EDITOR_ORDER,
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
    draft: facts.draft ?? null,
    metrics: facts.metrics ?? null,
    alta: facts.alta ?? null,
    tipos: facts.tipos ?? null,
    selectores: facts.selectores ?? null,
    validacion: facts.validacion ?? null,
    ack: facts.ack ?? null,
    conflicto: facts.conflicto ?? null,
    toggle_delete: facts.toggle_delete ?? null,
    revisiones: facts.revisiones ?? null,
    recarga: facts.recarga ?? null,
    problems,
  };
  writeFileSync(path.join(evidence, 'reglas-report.json'), `${JSON.stringify(report, null, 2)}\n`);

  const lines = [
    '# T08 — evidencia en navegador real: reglas, borradores y revisiones',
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
      ? 'Sin problemas: cada valor que la vista pinta es el que el servidor devuelve, el alta de los cuatro tipos y de los siete selectores se guarda tal cual, el rechazo por campo se lee junto a su campo, la regla sin selectores exige el reconocimiento del servidor, editar no duplica, el borrado exige confirmación, el 409 conserva el cambio y solo se reaplica al confirmar, y la revisión se guarda, se compara y se restaura sin tocar la red.'
      : `## Problemas (${problems.length})\n\n${problems.map((problem) => `- ${problem}`).join('\n')}`,
    '',
  ];
  writeFileSync(path.join(evidence, 'reglas-report.md'), lines.join('\n'));

  log(
    `${results.length} escenarios · ${results.reduce((total, record) => total + record.checks.length, 0)} comprobaciones · ${problems.length} problema(s)`,
  );
  if (problems.length > 0) {
    for (const problem of problems.slice(0, 25)) log(`  - ${problem}`);
    process.exitCode = 1;
  }
}

await main();
