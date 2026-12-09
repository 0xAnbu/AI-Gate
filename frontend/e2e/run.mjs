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
 *  3. comprueba cada estado contra el manifiesto de `expectations.mjs`, derivado del baseline:
 *     elementos presentes y ausentes, textos obligatorios, textos y nodos prohibidos, orden de los
 *     controles, secuencia de etiquetas de un panel y conjunto exacto de columnas. **Cualquier**
 *     incumplimiento es un fallo del arnés (código ≠ 0);
 *  4. comprueba la geometría por viewport con el valor esperado y su procedencia en `aigate.css`.
 *     Una medida fuera del rango es un fallo; una comprobación que no aplica al estado se informa
 *     como `n/a` y **no** cuenta como correcta;
 *  5. compara píxel a píxel con `/…/T00/visual/<viewport>/<state>.png` y **mide el piso de ruido
 *     entre motores de pintado** (la barra lateral, idéntica por construcción) para que el
 *     porcentaje de cada estado se pueda leer como señal o como rasterización. El porcentaje es
 *     informativo: no aprueba ni suspende nada;
 *  6. escribe `manifest.json`, `diff-report.json` y `diff-report.md`, y sale con 1 si algo falla o
 *     si un estado queda sin expectativas declaradas.
 *
 * No escribe en el directorio del T00 ni toca el árbol del repositorio (PYTHONDONTWRITEBYTECODE,
 * almacén y consola en un directorio temporal).
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { chromium } from 'playwright';

import { QUANTISATION, decodePng, imageStats, pixelDiff, sha256, textureFloor } from './png.mjs';
import { EXPECTATIONS, GEOMETRY } from './expectations.mjs';
import {
  BROWSER_ARGS,
  ROOT,
  VIEWPORTS,
  buildIfNeeded,
  freePort,
  log,
  prepareState,
  servedProvenance,
  startApi,
  stopApi,
  waitReady,
} from './stack.mjs';
import { MASKS, STATES } from './states.mjs';

const DEFAULT_EVIDENCE = '/home/kali/Development/.aigate-evidence/T04';
const BASELINE = '/home/kali/Development/.aigate-evidence/T00/visual';
const STATE_DIR = '/tmp/aigate-t04-e2e';

/**
 * Viewports del modo rápido (directiva de aceleración §4): 1440×900 es la resolución principal de
 * comparación y 1280×720 detecta problemas de espacio y desbordamiento. El conjunto completo de
 * cuatro (1920×1080 y 1024×768 incluidos) sigue disponible con `AIGATE_VIEWPORTS=full` o
 * `--viewports`, sin tocar capturas congeladas ni tolerancias.
 */
const FAST_VIEWPORTS = ['1440x900', '1280x720'];

const problems = [];
const structural = [];

function parseArgs(argv) {
  const args = {
    viewports: null,
    only: null,
    evidence: process.env.AIGATE_EVIDENCE_DIR ?? DEFAULT_EVIDENCE,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--viewports') args.viewports = argv[++i].split(',');
    else if (arg === '--only') args.only = argv[++i].split(',');
    else if (arg === '--evidence-dir') args.evidence = argv[++i];
    else problems.push(`argumento desconocido: ${arg}`);
  }
  return args;
}

/**
 * Comprueba un estado contra su manifiesto.
 *
 * Todo se resuelve en una sola visita al DOM (barato) y devuelve la lista de incumplimientos; el
 * recuento de comprobaciones se publica para que el informe distinga «no comprobado» de «correcto».
 * Además del DOM, dos familias de comprobaciones miran lo que el DOM no dice:
 *  - `styles`/`aligned`/`inputs` leen estilo y cajas calculadas (una zona de arrastre sin borde
 *    discontinuo, un control oculto de verdad, dos selectores desalineados);
 *  - `network` mira las peticiones que el navegador hizo durante el estado (que la página hable de
 *    verdad con `/traffic/replay`, no que su código lo mencione).
 */
async function checkStructure(page, state, requests) {
  const spec = EXPECTATIONS[state.id];
  const present = spec.present ?? [];
  const absent = spec.absent ?? [];
  const text = spec.text ?? [];
  const absentText = spec.absentText ?? [];
  const absentNode = spec.absentNode ?? [];
  const order = spec.order ?? [];
  const sequences = spec.sequences ?? [];
  const columns = spec.columns ?? [];
  const attributes = spec.attributes ?? [];
  const fieldOrder = spec.fieldOrder ?? null;
  const styles = spec.styles ?? [];
  const aligned = spec.aligned ?? [];
  const icons = spec.icons ?? [];
  const inputs = spec.inputs ?? [];
  const sizes = spec.sizes ?? [];
  const network = spec.network ?? [];
  const viewportWidth = page.viewportSize()?.width ?? 0;

  const facts = await page.evaluate(
    ({
      present,
      absent,
      text,
      absentText,
      absentNode,
      order,
      sequences,
      columns,
      attributes,
      fieldOrder,
      styles,
      aligned,
      icons,
      inputs,
      sizes,
      viewportWidth,
    }) => {
      const body = document.body.textContent ?? '';

      /** Nombre accesible del control, con el mismo recorrido que usa el navegador. */
      function accessibleName(node) {
        const labelledBy = node.getAttribute('aria-labelledby');
        if (labelledBy !== null && labelledBy !== '') {
          const target = document.getElementById(labelledBy.split(' ')[0]);
          if (target !== null) return target.textContent.trim();
        }
        if (node.id) {
          const labelled = document.querySelector(`label[for="${CSS.escape(node.id)}"]`);
          if (labelled !== null) return labelled.textContent.trim();
        }
        // Un grupo de opciones excluyentes es un campo: se nombra por su `radiogroup`.
        const group = node.closest('[role="radiogroup"]');
        if (group !== null) {
          const groupLabel = group.getAttribute('aria-labelledby');
          const target = groupLabel === null ? null : document.getElementById(groupLabel);
          if (target !== null) return target.textContent.trim();
        }
        const fieldset = node.closest('fieldset');
        if (fieldset !== null) {
          const legend = fieldset.querySelector('legend');
          if (legend !== null) return legend.textContent.trim();
        }
        const wrapper = node.closest('label');
        if (wrapper !== null) return wrapper.textContent.trim();
        if (node.getAttribute('role') === 'switch') return node.textContent.trim();
        return (node.getAttribute('aria-label') ?? '').trim();
      }

      // Nodos cuyo contenido íntegro coincide con un texto prohibido (controles, ayudas o
      // insignias inventados). Se mira el nodo hoja para no señalar a sus contenedores.
      const forbidden = absentNode.filter((needle) =>
        Array.from(document.querySelectorAll('body *')).some(
          (el) => el.children.length === 0 && (el.textContent ?? '').trim() === needle,
        ),
      );

      const ordered = order.map((selector) => ({
        selector,
        node: document.querySelector(selector),
      }));
      const orderProblems = [];
      for (let index = 1; index < ordered.length; index += 1) {
        const before = ordered[index - 1];
        const after = ordered[index];
        if (before.node === null || after.node === null) continue;
        if (
          (before.node.compareDocumentPosition(after.node) & Node.DOCUMENT_POSITION_FOLLOWING) ===
          0
        ) {
          orderProblems.push(`${after.selector} debe ir después de ${before.selector}`);
        }
      }

      const sequenceFacts = sequences.map((entry) => {
        const scope = document.querySelector(entry.scope);
        const found =
          scope === null
            ? []
            : Array.from(scope.querySelectorAll(entry.selector)).map((node) =>
                node.textContent.trim(),
              );
        const matches =
          found.length === entry.expected.length &&
          found.every((value, index) => value === entry.expected[index]);
        return { ...entry, found, matches };
      });

      const columnFacts = columns.map((entry) => {
        const table = document.querySelector(`${entry.selector} table`);
        const headers =
          table === null
            ? null
            : Array.from(table.querySelectorAll('thead th')).map((cell) => cell.textContent.trim());
        const matches =
          headers !== null &&
          headers.length === entry.expected.length &&
          headers.every((header, index) => header === entry.expected[index]);
        return { selector: entry.selector, matches, headers };
      });

      const attributeFacts = attributes.map((entry) => {
        const node = document.querySelector(entry.selector);
        const value = node === null ? null : node.getAttribute(entry.name);
        const matches =
          value !== null &&
          (entry.equals !== undefined
            ? value === entry.equals
            : (value ?? '').includes(entry.contains ?? ''));
        return { ...entry, value, matches };
      });

      // Estilo calculado, con ventana de viewport opcional: así se comprueba lo que cambia en un
      // punto de corte (a 1024 px las acciones del hero van en columna; a 1280, en fila).
      const styleFacts = styles
        .filter(
          (entry) =>
            (entry.viewport?.min === undefined || viewportWidth >= entry.viewport.min) &&
            (entry.viewport?.max === undefined || viewportWidth <= entry.viewport.max),
        )
        .map((entry) => {
          const node = document.querySelector(entry.selector);
          const value =
            node === null ? null : getComputedStyle(node).getPropertyValue(entry.property);
          return { ...entry, value, matches: value !== null && value.trim() === entry.equals };
        });

      // Alineación dentro de una fila: las cajas deben coincidir en el borde superior y/o el alto.
      const alignmentFacts = aligned.map((entry) => {
        const boxes = entry.selectors.map((selector) => {
          const node = document.querySelector(selector);
          if (node === null) return null;
          const rect = node.getBoundingClientRect();
          return { top: rect.top, height: rect.height };
        });
        const missing = boxes.some((box) => box === null);
        const tops = boxes.map((box) => box?.top ?? 0);
        const heights = boxes.map((box) => box?.height ?? 0);
        const spread = Math.max(...tops) - Math.min(...tops);
        const heightSpread = Math.max(...heights) - Math.min(...heights);
        const matches =
          !missing &&
          (entry.property === 'height'
            ? heightSpread <= entry.tolerance
            : spread <= entry.tolerance &&
              (entry.property === 'top' || heightSpread <= entry.tolerance));
        return { ...entry, missing, tops, heights, spread, heightSpread, matches };
      });

      const iconFacts = icons.map((entry) => {
        const node = document.querySelector(entry.selector);
        const icon = node === null ? null : node.querySelector('[data-icon]');
        const value = icon === null ? null : icon.getAttribute('data-icon');
        return { ...entry, value, matches: value === entry.icon };
      });

      // El control de fichero sigue siendo el control: existe, es `input[type=file]` y está
      // oculto a la vista sin desaparecer del árbol de accesibilidad ni del teclado.
      const inputFacts = inputs.map((entry) => {
        const node = document.querySelector(entry.selector);
        if (!(node instanceof HTMLInputElement)) {
          return { ...entry, found: node !== null, matches: false, detail: 'no es un input' };
        }
        const style = getComputedStyle(node);
        const hidden = Number(style.opacity) === 0 || node.getBoundingClientRect().height === 0;
        const matches =
          node.type === entry.type &&
          (entry.hidden === undefined || hidden === entry.hidden) &&
          !node.disabled;
        return {
          ...entry,
          found: true,
          matches,
          detail: `type=${node.type} opacity=${style.opacity} alto=${node.getBoundingClientRect().height} disabled=${node.disabled}`,
        };
      });

      // Tamaño del control: que un botón conserve el alto del baseline y que su etiqueta no se
      // parta. Un `flex` mal puesto en una columna estira el botón 100 px y esto lo delata.
      const sizeFacts = sizes
        .filter(
          (entry) =>
            (entry.viewport?.min === undefined || viewportWidth >= entry.viewport.min) &&
            (entry.viewport?.max === undefined || viewportWidth <= entry.viewport.max),
        )
        .map((entry) => {
          const measured = entry.selectors.map((selector) => {
            const node = document.querySelector(selector);
            if (node === null) return { selector, found: false };
            const style = getComputedStyle(node);
            const rect = node.getBoundingClientRect();
            const lineHeight = Number.parseFloat(style.lineHeight) || 0;
            const inner =
              rect.height -
              (Number.parseFloat(style.paddingTop) || 0) -
              (Number.parseFloat(style.paddingBottom) || 0) -
              (Number.parseFloat(style.borderTopWidth) || 0) -
              (Number.parseFloat(style.borderBottomWidth) || 0);
            return {
              selector,
              found: true,
              height: Math.round(rect.height * 100) / 100,
              width: Math.round(rect.width * 100) / 100,
              // Una sola línea de texto: el interior del control no pasa de línea y media.
              singleLine: lineHeight === 0 ? true : inner <= lineHeight * 1.5,
            };
          });
          const heights = measured.filter((item) => item.found).map((item) => item.height);
          const spread = heights.length === 0 ? 0 : Math.max(...heights) - Math.min(...heights);
          const longest = heights.length === 0 ? 0 : Math.max(...heights);
          const tolerance = entry.tolerance ?? 2;
          const singleLine = entry.singleLine === true;
          const missing = measured.filter((item) => !item.found).map((item) => item.selector);
          const tooTall =
            entry.maxHeight === undefined || longest === 0
              ? false
              : longest > entry.maxHeight + tolerance;
          const unequal = entry.equal === true && heights.length > 1 && spread > tolerance;
          const wrapped = singleLine && measured.some((item) => item.found && !item.singleLine);
          return {
            ...entry,
            measured,
            spread,
            longest,
            missing,
            tooTall,
            unequal,
            wrapped,
            matches: missing.length === 0 && !tooTall && !unequal && !wrapped,
          };
        });

      let fieldFacts = null;
      if (fieldOrder !== null) {
        const scope = document.querySelector(fieldOrder.scope);
        const names = [];
        if (scope !== null) {
          for (const node of scope.querySelectorAll(
            'input, select, textarea, [role="combobox"], [role="switch"]',
          )) {
            if (node.type === 'radio') {
              // Un grupo de opciones excluyentes es un solo campo: la leyenda se repite.
              if (names[names.length - 1] === accessibleName(node)) continue;
            }
            names.push(accessibleName(node));
          }
        }
        const matches =
          names.length === fieldOrder.expected.length &&
          names.every((value, index) => value === fieldOrder.expected[index]);
        fieldFacts = { ...fieldOrder, found: names, matches };
      }

      return {
        missing: present.filter((selector) => document.querySelector(selector) === null),
        unexpected: absent.filter((selector) => document.querySelector(selector) !== null),
        missingText: text.filter((needle) => !body.includes(needle)),
        unexpectedText: absentText.filter((needle) => body.includes(needle)),
        forbidden,
        orderProblems,
        sequenceFacts,
        columnFacts,
        attributeFacts,
        styleFacts,
        alignmentFacts,
        iconFacts,
        inputFacts,
        sizeFacts,
        fieldFacts,
      };
    },
    {
      present,
      absent,
      text,
      absentText,
      absentNode,
      order,
      sequences,
      columns,
      attributes,
      fieldOrder,
      styles,
      aligned,
      icons,
      inputs,
      sizes,
      viewportWidth,
    },
  );

  const networkFacts = network.map((entry) => {
    const hits = requests.filter((url) => url.includes(entry.pathContains)).length;
    return { ...entry, hits, matches: hits >= (entry.min ?? 1) };
  });

  const failures = [
    ...facts.missing.map((selector) => `falta ${selector}`),
    ...facts.unexpected.map((selector) => `no debería existir ${selector}`),
    ...facts.missingText.map((needle) => `falta el texto «${needle}»`),
    ...facts.unexpectedText.map((needle) => `no debería aparecer el texto «${needle}»`),
    ...facts.forbidden.map((needle) => `no debería existir el nodo «${needle}»`),
    ...facts.orderProblems,
    ...facts.sequenceFacts
      .filter((entry) => !entry.matches)
      .map(
        (entry) =>
          `orden de ${entry.selector} en ${entry.scope}: ${JSON.stringify(entry.found)} ≠ ${JSON.stringify(
            entry.expected,
          )}`,
      ),
    ...facts.columnFacts
      .filter((entry) => !entry.matches)
      .map(
        (entry) =>
          `columnas de ${entry.selector}: ${JSON.stringify(entry.headers)} ≠ ${JSON.stringify(
            columns.find((item) => item.selector === entry.selector)?.expected,
          )}`,
      ),
    ...facts.attributeFacts
      .filter((entry) => !entry.matches)
      .map(
        (entry) =>
          `${entry.selector}[${entry.name}] = ${JSON.stringify(entry.value)} (esperado ${
            entry.equals ?? `que contenga «${entry.contains}»`
          })`,
      ),
    ...facts.styleFacts
      .filter((entry) => !entry.matches)
      .map(
        (entry) =>
          `${entry.selector} { ${entry.property} } = ${JSON.stringify(entry.value)} ≠ ${JSON.stringify(
            entry.equals,
          )} a ${viewportWidth} px`,
      ),
    ...facts.alignmentFacts
      .filter((entry) => !entry.matches)
      .map(
        (entry) =>
          `alineación de ${entry.selectors.join(' · ')}: diferencias de ${entry.spread.toFixed(
            2,
          )} px (top) y ${entry.heightSpread.toFixed(2)} px (alto) > ${entry.tolerance} px`,
      ),
    ...facts.iconFacts
      .filter((entry) => !entry.matches)
      .map(
        (entry) =>
          `icono de ${entry.selector} = ${JSON.stringify(entry.value)} (esperado «${entry.icon}»)`,
      ),
    ...facts.inputFacts
      .filter((entry) => !entry.matches)
      .map((entry) => `${entry.selector}: ${entry.detail ?? 'no encontrado'}`),
    ...facts.sizeFacts
      .filter((entry) => !entry.matches)
      .map((entry) => {
        const detail = entry.measured
          .map((item) =>
            item.found
              ? `${item.selector} ${item.height} px${
                  entry.singleLine === true && !item.singleLine ? ' (etiqueta partida)' : ''
                }`
              : `${item.selector} ausente`,
          )
          .join(' · ');
        const why = [
          entry.missing.length > 0 ? 'falta un control' : '',
          entry.tooTall
            ? `alto ${entry.longest} px > ${entry.maxHeight}+${entry.tolerance ?? 2}`
            : '',
          entry.unequal ? `altos desiguales (${entry.spread} px)` : '',
          entry.wrapped ? 'etiqueta en dos líneas' : '',
        ]
          .filter((item) => item !== '')
          .join(', ');
        return `tamaño de ${entry.selectors.join(' · ')}: ${detail} → ${why}`;
      }),
    ...networkFacts
      .filter((entry) => !entry.matches)
      .map(
        (entry) =>
          `sin petición a ${entry.pathContains}: ${entry.hits} < ${entry.min ?? 1} durante el estado`,
      ),
    ...(facts.fieldFacts !== null && !facts.fieldFacts.matches
      ? [
          `orden de campos en ${facts.fieldFacts.scope}: ${JSON.stringify(
            facts.fieldFacts.found,
          )} ≠ ${JSON.stringify(facts.fieldFacts.expected)}`,
        ]
      : []),
  ];

  const checks =
    present.length +
    absent.length +
    text.length +
    absentText.length +
    absentNode.length +
    order.length +
    sequences.length +
    columns.length +
    attributes.length +
    facts.styleFacts.length +
    aligned.length +
    icons.length +
    inputs.length +
    sizes.length +
    network.length +
    (fieldOrder === null ? 0 : 1);

  structural.push({
    state: state.id,
    status: spec.status,
    checks,
    viewport: viewportWidth,
    failures,
    sizes: facts.sizeFacts.map((entry) => ({
      selectors: entry.selectors,
      limits: {
        maxHeight: entry.maxHeight ?? null,
        tolerance: entry.tolerance ?? 2,
        singleLine: entry.singleLine === true,
      },
      measured: entry.measured,
      matches: entry.matches,
    })),
  });
  return failures;
}

/**
 * Geometría y colisiones.
 *
 * Cada fila del informe declara si **aplica** al estado; las que no aplican se publican como `n/a`
 * y no cuentan como correctas. Los valores esperados y su procedencia están en `GEOMETRY`
 * (`aigate.css:136`, `:529` y `:536`).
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
    const table = document.querySelector('[data-testid="events-table"] table');
    const rows = table === null ? [] : Array.from(table.querySelectorAll('tbody tr'));
    const hero = document.querySelector('main section');
    const metrics = document.querySelectorAll('main article');
    const fixed = Array.from(document.querySelectorAll('body *')).filter((node) => {
      const style = getComputedStyle(node);
      if (style.position !== 'fixed' || node.getBoundingClientRect().width === 0) return false;
      // El velo de un diálogo modal es una capa prevista (contiene el propio diálogo); el resto de
      // elementos fijos no lo está.
      return node.querySelector('[role="dialog"]') === null;
    });
    return {
      sidebar: box(sidebar),
      main: box(main),
      topbar: box(topbar),
      hero: box(hero),
      hasTable: table !== null,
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
        testId: node.getAttribute('data-testid'),
        box: box(node),
      })),
    };
  });

  const expected = GEOMETRY[viewport.name];
  const failures = [];
  if (expected === undefined) {
    failures.push(`viewport sin geometría esperada declarada: ${viewport.name}`);
    return { facts, failures, rows: [] };
  }

  const rows = [];
  const push = (name, applicable, detail, ok) => {
    rows.push({ name, status: applicable ? (ok ? 'ok' : 'FALLA') : 'n/a', detail, ok });
    if (applicable && !ok) failures.push(`${name}: ${detail}`);
  };

  push(
    `sidebar ${expected.sidebar} px`,
    true,
    `${facts.sidebar?.width ?? '—'} px`,
    facts.sidebar !== null &&
      Math.abs(facts.sidebar.width - expected.sidebar) <= expected.tolerance,
  );
  push(
    `cabecera ${expected.topbar} px`,
    true,
    `${facts.topbar?.height ?? '—'} px (esperado ${expected.topbar} ± ${expected.tolerance})`,
    facts.topbar !== null && Math.abs(facts.topbar.height - expected.topbar) <= expected.tolerance,
  );
  push(
    `fila ${expected.row} px / th ${expected.head} px`,
    facts.hasTable,
    facts.hasTable
      ? `fila ${facts.table.row?.height ?? '—'} · th ${facts.table.head?.height ?? '—'}`
      : 'este estado no pinta la tabla de eventos',
    facts.hasTable &&
      facts.table.row !== null &&
      Math.abs(facts.table.row.height - expected.row) <= expected.rowTolerance &&
      (facts.table.head === null ||
        Math.abs(facts.table.head.height - expected.head) <= expected.rowTolerance),
  );
  push(
    'sin desbordamiento horizontal',
    true,
    `${facts.scrollWidth} ≤ ${facts.innerWidth + 1}`,
    facts.scrollWidth <= facts.innerWidth + 1,
  );
  push(
    'sin solape del menú con el contenido',
    true,
    facts.sidebar === null || facts.main === null
      ? 'no hay menú o contenido'
      : `${facts.main.left} ≥ ${facts.sidebar.right}`,
    facts.sidebar !== null && facts.main !== null && facts.main.left >= facts.sidebar.right - 0.5,
  );
  // El botón de ayuda contextual es `position: fixed` en el baseline (`.tour-help`); el resto de
  // elementos fijos no está previsto y taparía el contenido.
  const unexpectedFixed = facts.fixed.filter(
    (node) => node.tag !== 'ASIDE' && node.testId !== 'tour-help',
  );
  push(
    'sin elementos fijos inesperados sobre el contenido',
    true,
    unexpectedFixed.length === 0
      ? 'solo la ayuda del shell'
      : unexpectedFixed.map((n) => n.tag).join(', '),
    unexpectedFixed.length === 0,
  );
  push(
    'chips dentro del ancho de la cabecera',
    true,
    facts.chipOverflow.length === 0 ? 'ok' : facts.chipOverflow.join(', '),
    facts.chipOverflow.length === 0,
  );
  const heroOk = facts.hero === null || facts.hero.height >= 150;
  const metricOk = facts.metricMinHeight === null || facts.metricMinHeight >= 133;
  push(
    'hero ≥150 px y tarjetas ≥133 px',
    true,
    `hero ${facts.hero?.height ?? '—'} · métrica ${facts.metricMinHeight ?? '—'}`,
    heroOk && metricOk,
  );

  return { facts, failures, rows };
}

/** Una captura con sus invariantes de protocolo (dimensiones, peso, colores, DPR, zoom, movimiento). */
async function captureState(page, viewport, state, dir, outDir) {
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
      file: path.relative(outDir, file),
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

const percent = (share) => (share === undefined ? '—' : (share * 100).toFixed(2));

function reportMarkdown({ shots, diffs, noise, geometry, browser, structural, out, provenance }) {
  const lines = [];
  lines.push('# T04 · slice 2 — diff visual de la consola React frente al baseline (T00)');
  lines.push('');
  const viewportNames = [...new Set(shots.map((shot) => shot.viewport))].join(', ');
  lines.push(
    `Chromium ${browser} headless · ${new Set(shots.map((shot) => shot.state)).size} estados × ${new Set(shots.map((shot) => shot.viewport)).size} viewports (${viewportNames}) · capturas en \`${out}\`.`,
  );
  lines.push('');
  lines.push(
    'El porcentaje de píxeles es **informativo**: la aceptación la decide la estructura y la ' +
      'geometría contra el manifiesto derivado del baseline (`frontend/e2e/expectations.mjs`). ' +
      'El **piso de ruido** se mide en la barra lateral, región idéntica por construcción, y con ' +
      'el mismo desfase vertical que minimiza la diferencia global: lo que difiere ahí es ' +
      'rasterización entre motores de pintado, no diseño. Un porcentaje cercano al piso no ' +
      'significa paridad; significa que el número no aporta señal.',
  );
  lines.push('');
  lines.push('## Artefacto servido (medido sobre los bytes servidos)');
  lines.push('');
  if (provenance === null) {
    lines.push('No se pudo leer la procedencia del artefacto servido.');
  } else {
    lines.push(
      `La API sirve \`${provenance.bundle_dir}\` (es lo único que publica; \`AIGATE_CONSOLE_DIR\`, ` +
        '`AIGATE_POLICY_STORE` y `AIGATE_LAB_RUN_DIR` son directorios de **estado**, no el artefacto). ' +
        `Manifiesto de build \`dist/aigate-build.json\`: sha256 \`${provenance.build_manifest.sha256}\`, ` +
        `\`built_at\` ${provenance.build_manifest.built_at}.`,
    );
    lines.push('');
    lines.push('| Recurso servido | Bytes | sha256 servido | = disco | = manifiesto |');
    lines.push('| --- | ---: | --- | --- | --- |');
    lines.push(
      `| index.html (\`/\`) | ${provenance.index.bytes} | \`${provenance.index.sha256}\` | ${
        provenance.index.on_disk_matches ? 'sí' : 'NO'
      } | — |`,
    );
    for (const asset of provenance.assets) {
      lines.push(
        `| ${asset.path} | ${asset.bytes} | \`${asset.sha256}\` | ${
          asset.on_disk_matches ? 'sí' : 'NO'
        } | ${asset.manifest_matches ? 'sí' : 'NO'} |`,
      );
    }
  }
  lines.push('');
  lines.push('## Por estado y viewport');
  lines.push('');
  lines.push(
    '| Estado | Viewport | % píxeles (exacto) | % píxeles (perceptible) | Piso de textura | % con desfase óptimo | Desfase | Bandas de mayor diferencia | Estructura | Geometría |',
  );
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |');
  for (const shot of shots) {
    const diff = diffs.find(
      (entry) => entry.state === shot.state && entry.viewport === shot.viewport,
    );
    const floor = noise.find(
      (entry) => entry.state === shot.state && entry.viewport === shot.viewport,
    );
    const bands = (diff?.worstBands ?? [])
      .map((band) => `y ${band.from}-${band.to}: ${(band.share * 100).toFixed(1)} %`)
      .join(' · ');
    const structure = structural.find((entry) => entry.state === shot.state);
    const geo = geometry.find(
      (entry) => entry.state === shot.state && entry.viewport === shot.viewport,
    );
    const structureCell =
      structure === undefined
        ? 'sin expectativas'
        : structure.failures.length === 0
          ? `ok (${structure.checks})`
          : `FALLA (${structure.failures.length})`;
    const geoCell =
      geo === undefined
        ? 'no se mide'
        : geo.rows.filter((row) => row.status === 'FALLA').length > 0
          ? 'FALLA'
          : `ok (${geo.rows.filter((row) => row.status === 'ok').length}, n/a ${geo.rows.filter((row) => row.status === 'n/a').length})`;
    lines.push(
      `| ${shot.state} | ${shot.viewport} | ${percent(diff?.differShare)} | ${percent(diff?.perceptibleShare)} | ${percent(floor?.perceptibleShare)} | ${percent(diff?.bestShiftShare)} | ${diff?.bestShift ?? '—'} px | ${bands || '—'} | ${structureCell} | ${geoCell} |`,
    );
  }
  lines.push('');
  const floors = noise.filter((entry) => entry.perceptibleShare !== undefined);
  if (floors.length > 0) {
    lines.push(
      'Piso de textura por viewport (banda de la barra lateral que solo contiene textura, con su `y`): ' +
        [...new Set(floors.map((entry) => entry.viewport))]
          .map((viewport) => {
            const values = floors.filter((entry) => entry.viewport === viewport);
            // Dos extremos: la banda de fondo puro (mínimo) y la que el velo de un diálogo modal
            // cubre por completo (máximo), que es el coste de componer `backdrop-filter`.
            const lowest = values.reduce((acc, entry) =>
              entry.perceptibleShare < acc.perceptibleShare ? entry : acc,
            );
            const highest = values.reduce((acc, entry) =>
              entry.perceptibleShare > acc.perceptibleShare ? entry : acc,
            );
            return `${viewport} ${(lowest.perceptibleShare * 100).toFixed(2)} % (y ${lowest.band?.from}-${lowest.band?.to}) … ${(highest.perceptibleShare * 100).toFixed(2)} % con velo modal`;
          })
          .join(' · '),
    );
    lines.push('');
  }
  lines.push('## Estados no implementados por diseño');
  lines.push('');
  const designed = [
    ...new Map(
      structural
        .filter((entry) => entry.status === 'not-implemented-by-design')
        .map((entry) => [entry.state, entry]),
    ).values(),
  ];
  if (designed.length === 0) lines.push('Ninguno.');
  for (const entry of designed) {
    const spec = EXPECTATIONS[entry.state];
    lines.push(
      `- \`${entry.state}\` — **no implementado por diseño**, ticket ${spec.owner}. ${spec.gapReason ?? ''} ` +
        'El shell pinta el control en su estado declarado no disponible; este estado no se cuenta ' +
        'como visualmente aceptable.',
    );
  }
  lines.push('');
  lines.push('## Comprobaciones estructurales');
  lines.push(
    'Cada estado se comprueba en los cuatro viewports; el veredicto es el peor de ellos: un fallo ' +
      'en un viewport falla el estado.',
  );
  lines.push('');
  const perState = new Map();
  for (const entry of structural) {
    const current = perState.get(entry.state);
    if (current === undefined) {
      perState.set(entry.state, { ...entry, failures: [...entry.failures] });
    } else {
      for (const failure of entry.failures) {
        const line = `[${entry.viewport} px] ${failure}`;
        if (!current.failures.includes(line)) current.failures.push(line);
      }
    }
  }
  for (const entry of perState.values()) {
    lines.push(`### \`${entry.state}\``);
    lines.push('');
    if (entry.status === 'not-implemented-by-design') {
      lines.push(
        `No hay superficie migrada que comparar: ${entry.checks} comprobaciones de su manifiesto ` +
          'acreditan que el shell publica el control en su estado declarado **no disponible** y ' +
          'que no finge la superficie que pertenece a otro ticket. No se declara aceptable.',
      );
    } else {
      lines.push(
        entry.failures.length === 0
          ? `Cumple las ${entry.checks} comprobaciones de su manifiesto (${entry.status}).`
          : `**Falla** ${entry.failures.length} de ${entry.checks} comprobaciones:\n${entry.failures
              .map((failure) => `- ${failure}`)
              .join('\n')}`,
      );
    }
    lines.push('');
  }
  lines.push('## Huecos declarados');
  lines.push('');
  const gaps = Object.entries(EXPECTATIONS).flatMap(([state, spec]) =>
    (spec.gaps ?? []).map((gap) => ({ state, ...gap })),
  );
  if (gaps.length === 0) lines.push('Ninguno.');
  for (const gap of gaps) {
    lines.push(
      `- \`${gap.state}\` · ${gap.element} — ticket **${gap.owner}**. ${gap.reason} Se exige que el shell lo declare («${gap.declared}»).`,
    );
  }
  lines.push('');
  lines.push('## Tamaño de los controles portados');
  lines.push('');
  lines.push(
    'Alto medido de cada control cuyo tamaño fija el baseline (≤44 px, alturas iguales dentro del ' +
      'grupo y etiqueta en una línea). Es la medida que impide que un `flex` mal puesto estire un ' +
      'botón o lo comprima hasta partir su etiqueta.',
  );
  lines.push('');
  lines.push('| Estado | Viewport | Control | Alto | Una línea | Límite |');
  lines.push('| --- | --- | --- | ---: | --- | --- |');
  for (const entry of structural) {
    for (const group of entry.sizes ?? []) {
      for (const item of group.measured) {
        lines.push(
          `| ${entry.state} | ${entry.viewport} px | ${item.selector} | ${
            item.found ? `${item.height ?? '—'}` : '—'
          } | ${
            group.limits.singleLine !== true || !item.found ? '—' : item.singleLine ? 'sí' : 'no'
          } | ${group.limits.maxHeight === null ? '—' : `≤ ${group.limits.maxHeight} ± ${group.limits.tolerance}`} |`,
        );
      }
    }
  }
  lines.push('');
  lines.push('## Comprobaciones de geometría');
  lines.push('');
  lines.push('| Estado | Viewport | Comprobación | Resultado | Detalle |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const entry of geometry) {
    for (const row of entry.rows) {
      lines.push(
        `| ${entry.state} | ${entry.viewport} | ${row.name} | ${row.status} | ${row.detail} |`,
      );
    }
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const full = process.env.AIGATE_VIEWPORTS === 'full';
  const requested = args.viewports ?? (full ? null : FAST_VIEWPORTS);
  const viewports = VIEWPORTS.filter(
    (viewport) => requested === null || requested.includes(viewport.name),
  );
  log(
    `viewports: ${viewports.map((viewport) => viewport.name).join(', ')}` +
      `${full || args.viewports !== null ? ' (conjunto completo)' : ' (modo rápido · AIGATE_VIEWPORTS=full para los cuatro)'}`,
  );
  const states = STATES.filter((state) => args.only === null || args.only.includes(state.id));
  const out = path.join(args.evidence, 'react');

  buildIfNeeded();
  const storeDigest = prepareState(STATE_DIR);
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const api = startApi({ port, stateDir: STATE_DIR });
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  const shots = [];
  const diffs = [];
  const noise = [];
  const geometryReport = [];
  let browser;
  let browserVersion = 'desconocida';
  let provenance = null;
  try {
    const health = await waitReady(port, api, STATE_DIR);
    log(
      `API en ${base} (pid ${api.pid}) · frontend ${health.frontend.state} · almacén ${storeDigest.slice(0, 8)}`,
    );
    provenance = await servedProvenance(base);
    // La procedencia se exige, no se supone: si el artefacto servido no es el del árbol, la
    // captura no acredita nada y el arnés falla.
    if (!provenance.index.on_disk_matches) {
      problems.push('index.html servido ≠ frontend/dist/index.html');
    }
    for (const asset of provenance.assets) {
      if (!asset.on_disk_matches) problems.push(`${asset.path} servido ≠ frontend/dist`);
      if (!asset.manifest_matches) {
        problems.push(`${asset.path}: sha256 servido ≠ aigate-build.json`);
      }
    }
    log(
      `artefacto servido: ${path.relative(ROOT, provenance.bundle_dir)} · index ${provenance.index.sha256.slice(0, 12)} · ` +
        provenance.assets.map((asset) => `${asset.path} ${asset.bytes} B`).join(' · '),
    );
    browser = await chromium.launch({ headless: true, args: BROWSER_ARGS });
    browserVersion = browser.version();
    log(`Chromium ${browserVersion}`);
    for (const viewport of viewports) {
      const dir = path.join(out, viewport.name);
      mkdirSync(dir, { recursive: true });
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 1,
        locale: 'es-ES',
        timezoneId: 'UTC',
        colorScheme: 'dark',
        reducedMotion: 'reduce',
      });
      // Estado de partida: el operador ya pasó por el primer acceso. Las capturas selladas de T00
      // muestran la consola sin la tarjeta de ofrecimiento (solo el botón «?» en la esquina), así
      // que el arnés reproduce ese mismo estado en lugar de comparar contra una pantalla que el
      // baseline nunca fotografió. El ofrecimiento se evidencia aparte, en `e2e/tours.mjs`.
      await context.addInitScript(() => {
        try {
          window.localStorage.setItem(
            'aigate.tours.v2',
            JSON.stringify({
              schema: 2,
              content: 1,
              tours: {
                intro: { status: 'skipped', step: 0, offered: true },
                'seccion-trafico': { status: 'skipped', step: 0, offered: true },
                'seccion-reglas-borrador': { status: 'skipped', step: 0, offered: true },
                'seccion-reglas-simulacion': { status: 'skipped', step: 0, offered: true },
                'seccion-reglas-aplicacion': { status: 'skipped', step: 0, offered: true },
                'seccion-reglas-historial': { status: 'skipped', step: 0, offered: true },
              },
            }),
          );
        } catch {
          /* sin almacén: la consola funciona igual, solo se repetiría el ofrecimiento */
        }
      });
      const page = await context.newPage();
      const requests = [];
      page.on('request', (request) => requests.push(request.url()));
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(String(error)));
      for (const state of states) {
        const spec = EXPECTATIONS[state.id];
        if (spec === undefined) {
          problems.push(`${viewport.name}/${state.id}: estado sin expectativas declaradas`);
          continue;
        }
        log(`${viewport.name} · ${state.id}`);
        requests.length = 0;
        await state.run(page, base);
        const structureFailures = await checkStructure(page, state, requests);
        for (const failure of structureFailures) {
          problems.push(`${viewport.name}/${state.id} (estructura): ${failure}`);
        }
        const { facts, failures: geometryFailures, rows } = await checkGeometry(page, viewport);
        geometryReport.push({ viewport: viewport.name, state: state.id, rows });
        for (const failure of geometryFailures) {
          problems.push(`${viewport.name}/${state.id} (geometría): ${failure}`);
        }
        const captured = await captureState(page, viewport, state, dir, out);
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
          if (spec.compare === false) {
            // El motivo lo declara el manifiesto (`compareReason`); el texto de «no implementado
            // por diseño» se reserva para los estados que de verdad lo están.
            const designed = spec.status === 'not-implemented-by-design';
            diffs.push({
              state: state.id,
              viewport: viewport.name,
              status: spec.status,
              comparable: false,
              reason:
                spec.compareReason ??
                (designed
                  ? `no implementado por diseño (${spec.owner}): no hay superficie del baseline que comparar`
                  : 'el manifiesto declara que este estado no se compara píxel a píxel y no explica por qué'),
              compare: false,
            });
          } else {
            const diff = {
              state: state.id,
              viewport: viewport.name,
              ...pixelDiff(captured.png, baseline),
            };
            diffs.push(diff);
            // Piso de ruido: la barra lateral es idéntica por construcción. Se mide con el mismo
            // desfase vertical que minimiza la diferencia global, para que el número no mezcle
            // rasterización con desplazamiento.
            const sidebarWidth = facts.sidebar?.width ?? 0;
            noise.push({
              state: state.id,
              viewport: viewport.name,
              ...textureFloor(captured.png, baseline, 0, Math.round(sidebarWidth)),
            });
          }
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

  const manifest = {
    ticket: 'T04',
    slice: 2,
    generated_at_utc: new Date().toISOString(),
    harness: 'frontend/e2e/run.mjs',
    expectations_file: 'frontend/e2e/expectations.mjs',
    browser: { name: 'chromium', version: browserVersion, headless: true, args: BROWSER_ARGS },
    platform: { os: process.platform, arch: process.arch, node: process.version },
    stack: {
      module: 'python -m aigate.api',
      api_base: base,
      // Lo que se sirve se lee de los bytes servidos, no de una suposición: `index.html` y cada
      // recurso que referencia, con su `sha256`, comparados con `frontend/dist` y con el hash que
      // declara `dist/aigate-build.json`.
      served: provenance,
      state_dirs: {
        note:
          'AIGATE_CONSOLE_DIR, AIGATE_POLICY_STORE y AIGATE_LAB_RUN_DIR son directorios de ESTADO ' +
          '(diario de la consola, revisiones, artefactos del laboratorio); no publican la interfaz.',
        console_dir: path.join(STATE_DIR, 'console'),
        policy_store: path.join(STATE_DIR, 'policy'),
        lab_run_dir: path.join(STATE_DIR, 'run'),
        policy_store_source: 'var/demo/policy (el mismo del T00)',
        policy_store_digest: storeDigest,
      },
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
    expectations: Object.fromEntries(
      states.map((state) => [state.id, EXPECTATIONS[state.id] ?? null]),
    ),
    shots,
    diffs,
    noise,
    structural,
    geometry: geometryReport,
    problems,
  };
  writeFileSync(path.join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(
    path.join(out, 'diff-report.json'),
    `${JSON.stringify({ diffs, noise, structural, geometry: geometryReport, problems }, null, 2)}\n`,
  );
  writeFileSync(
    path.join(out, 'diff-report.md'),
    reportMarkdown({
      shots,
      diffs,
      noise,
      geometry: geometryReport,
      browser: browserVersion,
      structural,
      out,
      provenance,
    }),
  );

  for (const state of states) {
    if (EXPECTATIONS[state.id] === undefined) problems.push(`estado sin expectativas: ${state.id}`);
  }
  const designed = structural.filter((entry) => entry.status === 'not-implemented-by-design');
  for (const entry of designed) {
    const spec = EXPECTATIONS[entry.state];
    if (spec.owner === undefined) {
      problems.push(`estado no implementado sin ticket propietario: ${entry.state}`);
    }
  }
  const floorValues = noise
    .map((entry) => entry.perceptibleShare)
    .filter((value) => value !== undefined);

  log(`${shots.length} capturas · ${diffs.length} comparaciones · ${problems.length} problema(s)`);
  log(
    floorValues.length === 0
      ? 'piso de textura: no medido'
      : `piso de textura entre motores (banda de la barra lateral sin contenido): ${(
          Math.min(...floorValues) * 100
        ).toFixed(2)} % … ${(Math.max(...floorValues) * 100).toFixed(
          2,
        )} % con velo modal (${QUANTISATION} niveles de cuantización)`,
  );
  log(`informe: ${path.join(out, 'diff-report.md')}`);
  if (problems.length > 0) {
    for (const problem of problems) log(`  - ${problem}`);
    process.exitCode = 1;
  }
}

await main();
