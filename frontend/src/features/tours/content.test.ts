/**
 * Reconciliación del contenido con el inventario del baseline.
 *
 * El peligro real de un contenido declarativo no es que un texto esté feo: es que un paso
 * desaparezca sin que nadie lo note (porque su objetivo no existe todavía) y la cobertura baje en
 * silencio. Estas pruebas fijan la aritmética del inventario —10 recorridos, 88 pasos,
 * 87 funcionalidades, 92 objetivos— contra la copia literal del baseline que vive en `pending.ts`,
 * así que quitar un paso del catálogo sin declararlo pendiente (o al revés) falla.
 *
 * También comprueban lo que el contenido **no** puede hacer: ninguna acción privilegiada, ningún
 * HTML del baseline colado como marcado y ninguna funcionalidad publicada sin explicación.
 */

import { describe, expect, it } from 'vitest';

import { conditionFor, TOUR_ANCHORS, TOUR_ANCHOR_IDS, findAnchor } from './anchors';
import { nextOffer } from './offer';
import { emptyProgress } from './storage';
import { TOUR_CATALOG, TOUR_REGISTRY } from './content';
import {
  BASELINE_FEATURE_IDS,
  BASELINE_TARGETS,
  BASELINE_TOURS,
  OWNER_SCOPE,
  PENDING_ANCHORS,
  PENDING_FEATURES,
  PENDING_STEPS,
  RECONCILIATION,
  type OwnerTicket,
} from './pending';
import { PRIVILEGED_ACTIONS, SAFE_STEP_ACTIONS } from './types';

const CATALOG_STEPS = TOUR_CATALOG.tours.flatMap((tour) =>
  tour.steps.map((step) => ({ tour, step })),
);

const OWNERS: readonly OwnerTicket[] = ['T06', 'T07', 'T08', 'T09', 'T10', 'T11'];

describe('inventario del baseline', () => {
  it('declara las cifras del baseline y coinciden con su copia literal', () => {
    expect(RECONCILIATION).toEqual({ tours: 10, steps: 88, features: 87, targets: 92 });
    expect(BASELINE_TOURS).toHaveLength(RECONCILIATION.tours);
    expect(BASELINE_TOURS.flatMap((tour) => tour.stepIds)).toHaveLength(RECONCILIATION.steps);
    expect(BASELINE_FEATURE_IDS).toHaveLength(RECONCILIATION.features);
    expect(new Set(BASELINE_FEATURE_IDS).size).toBe(RECONCILIATION.features);
    expect(BASELINE_TARGETS).toHaveLength(RECONCILIATION.targets);
    expect(new Set(BASELINE_TARGETS.map((target) => target.id)).size).toBe(RECONCILIATION.targets);
  });

  it('reparte los 92 objetivos entre anclajes del shell y tickets propietarios, sin huecos', () => {
    const anchored = BASELINE_TARGETS.filter((target) => target.owner === null);
    const pending = BASELINE_TARGETS.filter((target) => target.owner !== null);
    expect(anchored.length + pending.length).toBe(92);
    // Un objetivo «publicado» apunta a un anclaje que existe en el shell...
    for (const target of anchored) expect(TOUR_ANCHOR_IDS.has(target.anchor)).toBe(true);
    // ...y lo usa un paso ejecutable, salvo los dos objetivos de la barra lateral que la
    // introducción explica con una sola tarjeta (`intro-sidebar`, que resalta la navegación y
    // nombra la marca y el pie). Se nombran aquí para que un anclaje huérfano nuevo falle.
    const used = new Set(CATALOG_STEPS.map(({ step }) => step.target));
    // `rs-confirm`, `compare-new` y `restore-open` se nombran aparte porque son el segundo control
    // de su paso: el botón de confirmación del diálogo de restauración (solo existe abierto), el
    // selector «hasta» y el botón de restauración. Los explica el paso de su bloque —`h-restore`
    // los cubre y ancla el selector desde el que se llega a ellos—, y nombrarlos aquí mantiene el
    // fallo ante un anclaje huérfano nuevo.
    // `ack-rm` es el reconocimiento de retirada total: solo existe mientras hay una confirmación
    // preparada que retira todas las reglas, y prepararla es una acción privilegiada que el motor
    // de tutoriales no puede ejecutar. Su paso (`a-ack`) explica el caso y ancla el botón que la
    // marca habilita (`apply-confirm`).
    expect(
      anchored.filter((target) => !used.has(target.anchor)).map((target) => target.id),
    ).toEqual(['brand', 'sidebar-lab', 'rs-confirm', 'ack-rm', 'compare-new', 'restore-open']);
    // Un objetivo pendiente tiene ticket, y el anclaje que pide no existe todavía (si existiera,
    // el paso podría publicarse hoy en vez de esperar).
    for (const target of pending) {
      expect(OWNERS).toContain(target.owner);
      expect(TOUR_ANCHOR_IDS.has(target.anchor)).toBe(false);
    }
    const anchorsToAdd = new Set(PENDING_STEPS.flatMap((step) => step.anchorsToAdd));
    for (const anchor of anchorsToAdd) expect(pending.map((t) => t.anchor)).toContain(anchor);
    // Cada anclaje pendiente está documentado con su motivo y su ticket, sin huérfanos.
    const documented = new Set(PENDING_ANCHORS.map((entry) => entry.anchor));
    for (const entry of PENDING_ANCHORS) {
      expect(OWNERS).toContain(entry.owner);
      expect(TOUR_ANCHOR_IDS.has(entry.anchor)).toBe(false);
      expect(entry.reason.trim().length).toBeGreaterThan(10);
    }
    expect(documented.size).toBe(PENDING_ANCHORS.length);
    for (const anchor of anchorsToAdd) expect(documented.has(anchor)).toBe(true);
  });
});

describe('reconciliación pasos ejecutables + pendientes', () => {
  it('cada recorrido del baseline conserva todos sus pasos, en orden', () => {
    for (const tour of BASELINE_TOURS) {
      const pending = PENDING_STEPS.filter((step) => step.tourId === tour.id).map((s) => s.stepId);
      const executable = (
        TOUR_CATALOG.tours.find((candidate) => candidate.id === tour.id)?.steps ?? []
      ).map((step) => step.id);
      const declared = [...executable, ...pending];
      expect(new Set(declared).size).toBe(declared.length);
      // Mismos pasos, ni uno más ni uno menos...
      expect([...declared].sort()).toEqual([...tour.stepIds].sort());
      // ...y el orden relativo del catálogo es el del baseline (no se reordena el recorrido).
      expect(executable.filter((id) => tour.stepIds.includes(id))).toEqual(
        tour.stepIds.filter((id) => executable.includes(id)),
      );
    }
  });

  it('las cifras declaradas cuadran con el catálogo y el inventario pendiente', () => {
    expect(TOUR_CATALOG.tours).toHaveLength(RECONCILIATION.tours);
    expect(CATALOG_STEPS.length + PENDING_STEPS.length).toBe(RECONCILIATION.steps);
    expect(TOUR_CATALOG.features.length + PENDING_FEATURES.length).toBe(RECONCILIATION.features);
    const featureIds = [
      ...TOUR_CATALOG.features.map((feature) => feature.id),
      ...PENDING_FEATURES.map((feature) => feature.id),
    ];
    expect(new Set(featureIds).size).toBe(featureIds.length);
    expect([...featureIds].sort()).toEqual([...BASELINE_FEATURE_IDS].sort());
  });

  it('una funcionalidad no se publica si solo la explica un paso pendiente', () => {
    const pendingOnly = new Set(PENDING_FEATURES.map((feature) => feature.id));
    for (const { step } of CATALOG_STEPS) {
      for (const feature of step.covers ?? []) expect(pendingOnly.has(feature)).toBe(false);
    }
    // …y toda funcionalidad pendiente tiene al menos un paso pendiente que la explique.
    const explained = new Set(PENDING_STEPS.flatMap((step) => step.covers));
    for (const feature of pendingOnly) expect(explained.has(feature)).toBe(true);
  });

  it('cada paso pendiente nombra su ticket y el anclaje que falta', () => {
    for (const step of PENDING_STEPS) {
      expect(OWNERS).toContain(step.owner);
      expect(OWNER_SCOPE[step.owner].length).toBeGreaterThan(0);
      if (step.blocker === 'missing-feature') {
        // Un anclaje sin la funcionalidad detrás sería un elemento ficticio: se migra primero.
        expect(step.covers.length).toBeGreaterThan(0);
      } else {
        expect(step.anchorsToAdd.length).toBeGreaterThan(0);
      }
      for (const anchor of step.anchorsToAdd) {
        // El anclaje que falta tampoco puede existir ya: si existiera, el paso sería ejecutable.
        expect(TOUR_ANCHOR_IDS.has(anchor)).toBe(false);
      }
      if (step.blocker === 'missing-await') expect(step.anchorsToAdd).toContain('rule-editor');
      // Un paso que espera un estado que el motor no puede provocar declara el anclaje que lo
      // publica y el motivo, igual que los demás: nada de huecos anónimos.
      if (step.blocker === 'missing-state') expect(step.anchorsToAdd.length).toBeGreaterThan(0);
    }
    // Todos los dueños del reparto son tickets reales y ninguno de los que ya cerró su ámbito
    // conserva pasos aquí. Propiedad resuelta (T07, `R-LOW-2` de la revisión de T06): el paso
    // `t-time` y su anclaje `events-time-filter` pertenecen al ámbito de filtros, que es T07; T06
    // los publicó al migrar el control y T07 ejecuta el paso y comprueba que el anclaje resuelve un
    // elemento real. T08 cierra igual su ámbito: sus trece pasos (borrador, editor y conflicto) ya
    // tienen anclaje en el shell, así que deja de tener pasos pendientes. Se afirma en vez de
    // excluir a los cerrados de la comparación, que habría dado por bueno cualquier reparto nuevo.
    // T06 conserva un solo paso: el interruptor de evidencia ML del baseline ya no existe —la
    // probabilidad la publica siempre el servidor con su bundle fijo—, así que su paso espera a un
    // control que nadie va a publicar y no se ejecuta contra un anclaje ficticio.
    const owners = new Set(PENDING_STEPS.map((step) => step.owner));
    for (const closed of ['T07', 'T09', 'T10', 'T11'] as const)
      expect(owners.has(closed)).toBe(false);
    expect(PENDING_STEPS.filter((step) => step.owner === 'T06').map((step) => step.stepId)).toEqual(
      ['t-model'],
    );
    // T08 no conserva ningún paso por falta de anclaje o de funcionalidad: sus doce pasos de
    // borrador y editor ya se ejecutan. Solo queda `r-conflict`, y por un motivo que no es un
    // hueco de este ticket: el aviso de conflicto solo existe después de un 409 real y el motor
    // de tutoriales no ejecuta mutaciones, así que no puede provocarlo. Se nombra aquí para que
    // un reparto nuevo no se cuele en el hueco.
    expect(PENDING_STEPS.filter((step) => step.owner === 'T08').map((step) => step.stepId)).toEqual(
      ['r-conflict'],
    );
    // T09 cierra su ámbito entero: los cinco pasos de simulación (impacto, plan, tabla de
    // traducibilidad y los dos del flujo) apuntan a anclajes que el shell publica y la
    // funcionalidad está migrada, así que no deja ninguno en el inventario pendiente.
    expect(PENDING_STEPS.filter((step) => step.owner === 'T09')).toEqual([]);
    // T10 cierra su ámbito entero: los trece pasos de aplicación, operaciones, historial y
    // recuperaciones apuntan a anclajes que el shell publica y la funcionalidad está migrada.
    expect(PENDING_STEPS.filter((step) => step.owner === 'T10')).toEqual([]);
    // T11 cierra su ámbito entero: la verificación de conectividad con su botón, la evidencia
    // completa y la última operación —más el paso de verificación del flujo— apuntan a anclajes
    // que el shell publica y la funcionalidad está migrada.
    expect(PENDING_STEPS.filter((step) => step.owner === 'T11')).toEqual([]);
    expect([...owners].toSorted()).toEqual(
      OWNERS.filter(
        (owner) => owner !== 'T07' && owner !== 'T09' && owner !== 'T10' && owner !== 'T11',
      ).toSorted(),
    );
  });
});

describe('catálogo ejecutable', () => {
  it('todo objetivo es un anclaje del shell y declara el `reach` que su estado impone', () => {
    for (const { step } of CATALOG_STEPS) {
      if (step.target === null) continue;
      const anchor = findAnchor(step.target);
      expect(anchor).toBeDefined();
      expect(step.reach ?? 'required').toBe(
        anchor?.state === 'conditional' ? 'conditional' : 'required',
      );
    }
  });

  it('los recorridos conservan la cabecera del baseline', () => {
    for (const tour of TOUR_CATALOG.tours) {
      const baseline = BASELINE_TOURS.find((candidate) => candidate.id === tour.id);
      expect(baseline).toBeDefined();
      expect(tour.level).toBe(baseline?.level);
      expect(tour.title).toBe(baseline?.title);
      expect(tour.section).toBe(baseline?.section);
      expect(tour.summary).toBe(baseline?.summary);
    }
  });

  it('ningún paso publica marcado: el cuerpo es texto', () => {
    for (const { step } of CATALOG_STEPS) {
      expect(step.body).not.toMatch(/<[a-z/!]/i);
      expect(step.note ?? '').not.toMatch(/<[a-z/!]/i);
      expect(step.title).not.toMatch(/<[a-z/!]/i);
      expect(step.body.trim().length).toBeGreaterThan(0);
    }
  });

  it('el contenido no puede ejecutar ninguna mutación privilegiada', () => {
    // La lista segura es exactamente la del motor: nadie la amplía desde el contenido.
    // Las acciones seguras son exactamente las que el motor implementa y usa algún paso: elegir el
    // primer evento del inspector, abrir el editor de regla (lo que el baseline hacía con
    // `prepare`) y activar la fuente de demostración que hace existir el paginador. Ninguna
    // escribe en el almacén ni llama a la red.
    expect([...SAFE_STEP_ACTIONS]).toEqual([
      'select-first-event',
      'open-rule-editor',
      'select-wide-source',
    ]);
    const privileged = new Set<string>(PRIVILEGED_ACTIONS);
    for (const action of SAFE_STEP_ACTIONS) expect(privileged.has(action)).toBe(false);

    for (const { tour, step } of CATALOG_STEPS) {
      const declared: readonly string[] = step.act ?? [];
      expect(declared.every((action) => !privileged.has(action))).toBe(true);
      expect(
        declared.every((action) => (SAFE_STEP_ACTIONS as readonly string[]).includes(action)),
      ).toBe(true);
      // Ni el título ni el cuerpo prometen una acción que el motor no ejecuta.
      expect(`${tour.title} ${step.title} ${step.body}`).not.toMatch(
        /\b(aplicar ahora|aplicar la revisi[oó]n|guardar la revisi[oó]n|crear la regla|borrar la regla)\b/i,
      );
    }
  });

  it('todo paso condicional tiene una condición nombrable y llega a su objetivo', () => {
    const conditional = CATALOG_STEPS.filter(({ step }) => step.reach === 'conditional');
    expect(conditional.length).toBeGreaterThan(0);
    for (const { step } of conditional) {
      // El shell declara la condición; el motor la usa para nombrar lo que falta si no llega.
      expect(conditionFor(step.target ?? '')).toBeTruthy();
    }
    // Los pasos que dependen de un estado que la vista puede alcanzar lo piden con una acción
    // segura; los que dependen de datos (métricas, tabla, historial, paginación) no la necesitan.
    const reachable = conditional.filter(({ step }) => step.target === 'detail-panel');
    expect(reachable.length).toBeGreaterThan(0);
    for (const { step } of reachable) {
      expect(step.act ?? []).toContain('select-first-event');
    }
  });

  it('el ofrecimiento de primer acceso está declarado y el motor ya lo resuelve', () => {
    // `tour_runtime.js:376-405`: la intro y el tutorial de cada sección, nunca un flujo de trabajo.
    const offered = TOUR_CATALOG.tours.filter((tour) => tour.offered === true);
    expect(offered.map((tour) => tour.id).sort()).toEqual(
      [
        'intro',
        'seccion-reglas-aplicacion',
        'seccion-reglas-borrador',
        'seccion-reglas-historial',
        'seccion-reglas-simulacion',
        'seccion-trafico',
      ].sort(),
    );
    for (const tour of offered) expect(tour.level).toBeLessThan(3);
    // T12: el motor resuelve el ofrecimiento contra el progreso real (una vez por recorrido, la
    // introducción primero y la sección después), no lo deja como declaración. Si alguien borra
    // `offer.ts` o el efecto del proveedor, esta prueba y las del proveedor fallan.
    const empty = emptyProgress(RECONCILIATION.tours);
    expect(nextOffer(TOUR_REGISTRY, empty, null)?.id).toBe('intro');
    const sectionAfterIntro = {
      ...empty,
      tours: { intro: { status: 'skipped' as const, step: 0, offered: true } },
    };
    expect(nextOffer(TOUR_REGISTRY, sectionAfterIntro, 'reglas')?.id).toBe(
      'seccion-reglas-borrador',
    );
    expect(nextOffer(TOUR_REGISTRY, empty, 'reglas')?.id).toBe('intro');
  });

  it('el catálogo no conoce anclajes que el shell no publique', () => {
    // El inventario de anclajes no se toca desde el contenido: 60 exactos (los 29 de T04/T05, el
    // que publica T06 en el control que ancla —`events-time-filter`—, los nueve de T08 —la tira de
    // métricas de Reglas, la selección de regla con sus dos acciones y el editor con sus cuatro
    // anclajes— y los tres de T09: el panel de impacto, el del plan y la tabla de traducibilidad
    // de la simulación). El conmutador de evidencia ML del baseline ya no existe —la probabilidad
    // la publica siempre el servidor—, así que su paso queda pendiente con su anclaje declarado. El
    // diálogo de conflicto tampoco se publica: el aviso solo existe tras un 409 real y un paso no
    // puede provocarlo, así que su paso sigue pendiente.
    // T10 publica los trece del ámbito de aplicación e historial: el panel de estado del helper y
    // su botón, las operaciones pendientes con su acción Resolver, la confirmación preparada con
    // su reconocimiento de retirada total, la revinculación del namespace, los dos selectores de
    // comparación, la restauración con su diálogo y los paneles de operaciones y recuperaciones.
    // T11 publica los cuatro de la verificación: el panel con el veredicto y su vigencia, el botón
    // que ejecuta las sondas, la evidencia completa y el panel de la última operación.
    // La simulación publica además la zona de carga de eventos (`sim-upload`): cargar datos es una
    // capacidad de esa vista, aunque ningún paso del recorrido la señale todavía.
    expect(TOUR_ANCHORS).toHaveLength(60);
    for (const { step } of CATALOG_STEPS) {
      if (step.target === null) continue;
      expect(TOUR_ANCHORS.some((anchor) => anchor.id === step.target)).toBe(true);
    }
  });

  it('el registro indexa los diez recorridos y todas las funcionalidades', () => {
    expect(TOUR_REGISTRY.tours.size).toBe(RECONCILIATION.tours);
    expect(TOUR_REGISTRY.features.size).toBe(TOUR_CATALOG.features.length);
    expect(TOUR_REGISTRY.tours.get('intro')?.steps).toHaveLength(8);
    expect(TOUR_REGISTRY.tours.get('seccion-trafico')?.steps.length).toBeGreaterThan(0);
  });
});
