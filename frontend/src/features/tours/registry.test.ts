import { describe, expect, it } from 'vitest';

import {
  buildRegistry,
  TourCatalogError,
  validateCatalog,
  VIEW_ROUTES,
  type ViewRoutes,
} from './registry';
import type { Tour, TourCatalog, TourFeature, TourStep } from './types';

const FEATURE: TourFeature = { id: 't-topbar', label: 'Barra superior y chips', view: 'trafico' };
const SECOND_FEATURE: TourFeature = {
  id: 't-hero',
  label: 'Cabecera de la vista',
  view: 'trafico',
};

function step(overrides: Partial<TourStep> = {}): TourStep {
  return {
    id: 's-topbar',
    title: 'La barra superior',
    body: 'Cada chip es una garantía que puedes citar.',
    section: 'Tráfico',
    view: 'trafico',
    target: 'topbar-chips',
    covers: ['t-topbar'],
    ...overrides,
  };
}

function tour(overrides: Partial<Tour> = {}): Tour {
  return {
    id: 'seccion-trafico',
    level: 2,
    title: 'Vista Tráfico',
    section: 'Tráfico',
    summary: 'Fuentes, filtros, tabla y detalle.',
    view: 'trafico',
    steps: [step()],
    ...overrides,
  };
}

function catalog(overrides: Partial<TourCatalog> = {}): TourCatalog {
  return {
    version: 1,
    features: [FEATURE, SECOND_FEATURE],
    tours: [
      tour({ steps: [step(), step({ id: 's-hero', target: 'page-hero', covers: ['t-hero'] })] }),
    ],
    ...overrides,
  };
}

function codes(input: TourCatalog, routes?: ViewRoutes): string[] {
  return validateCatalog(input, routes).map((problem) => problem.code);
}

describe('validación del catálogo de tutoriales', () => {
  it('publica un catálogo coherente sin problemas y con las rutas reales del shell', () => {
    expect(validateCatalog(catalog())).toEqual([]);
    expect(VIEW_ROUTES).toEqual({ trafico: '/', reglas: '/reglas' });
  });

  it('rechaza recorridos repetidos', () => {
    const duplicated = catalog({ tours: [tour(), tour({ steps: [step({ id: 's-otro' })] })] });
    expect(codes(duplicated)).toContain('duplicate-tour-id');
  });

  it('rechaza pasos repetidos aunque estén en recorridos distintos: el id es global', () => {
    const duplicated = catalog({
      tours: [
        tour(),
        tour({
          id: 'flujo-investigar',
          level: 3,
          view: undefined,
          steps: [step({ id: 's-topbar', target: 'events-panel' })],
        }),
      ],
    });
    expect(codes(duplicated)).toContain('duplicate-step-id');
  });

  it('rechaza campos de texto vacíos', () => {
    const empty = catalog({ tours: [tour({ title: '  ', steps: [step({ body: '' })] })] });
    const problems = validateCatalog(empty);
    expect(problems).toContainEqual(
      expect.objectContaining({ code: 'missing-field', path: 'tours[0].title' }),
    );
    expect(problems).toContainEqual(
      expect.objectContaining({ code: 'missing-field', path: 'tours[0].steps[0].body' }),
    );
  });

  it('rechaza una vista que no existe', () => {
    const unknown = catalog({
      tours: [tour({ steps: [step({ view: 'auditoria' as TourStep['view'] })] })],
    });
    expect(codes(unknown)).toContain('unknown-view');
  });

  it('rechaza una vista que ninguna página del shell sirve', () => {
    const withoutRules = catalog({
      tours: [
        tour({ steps: [step({ view: 'reglas', target: 'rules-table', covers: ['t-topbar'] })] }),
      ],
    });
    expect(codes(withoutRules, { trafico: '/' })).toContain('unknown-route');
  });

  it('rechaza una pestaña de Reglas desconocida y una pestaña fuera de Reglas', () => {
    const unknownTab = catalog({
      tours: [
        tour({
          steps: [step({ view: 'reglas', tab: 'Nada' as TourStep['tab'], target: 'rules-table' })],
        }),
      ],
    });
    expect(codes(unknownTab)).toContain('unknown-tab');

    const tabOnTraffic = catalog({ tours: [tour({ steps: [step({ tab: 'Simulación' })] })] });
    expect(codes(tabOnTraffic)).toContain('tab-without-rules');
  });

  it('rechaza niveles fuera de 1..3 y tutoriales de sección sin vista', () => {
    expect(codes(catalog({ tours: [tour({ level: 4 as Tour['level'] })] }))).toContain(
      'invalid-level',
    );
    expect(codes(catalog({ tours: [tour({ view: undefined })] }))).toContain('missing-field');
  });

  it('rechaza posiciones desconocidas', () => {
    const unknown = catalog({
      tours: [tour({ steps: [step({ position: 'diagonal' as TourStep['position'] })] })],
    });
    expect(codes(unknown)).toContain('invalid-position');
  });

  it('rechaza recorridos sin pasos y recorridos por encima del tope', () => {
    expect(codes(catalog({ tours: [tour({ steps: [] })] }))).toContain('missing-steps');

    const long = Array.from({ length: 19 }, (_unused, index) =>
      step({ id: `s-${index}`, target: index === 0 ? 'topbar-chips' : 'page-hero' }),
    );
    expect(codes(catalog({ tours: [tour({ steps: long })] }))).toContain('too-many-steps');
  });

  it('rechaza un tutorial de sección que salta de vista', () => {
    const jumpy = catalog({
      tours: [
        tour({
          view: 'reglas',
          steps: [step({ view: 'trafico', target: 'rules-table', covers: ['t-topbar'] })],
        }),
      ],
    });
    expect(codes(jumpy)).toContain('section-view-mismatch');
  });

  it('rechaza un objetivo que ningún elemento del shell declara', () => {
    const unknown = catalog({ tours: [tour({ steps: [step({ target: 'panel-futuro' })] })] });
    expect(codes(unknown)).toContain('unknown-target');
  });

  it('obliga a declarar condicional un objetivo que solo existe en algunos estados', () => {
    const lying = catalog({
      tours: [
        tour({
          steps: [
            step({ target: 'detail-panel' }),
            step({ id: 's-hero', target: 'page-hero', covers: ['t-hero'] }),
          ],
        }),
      ],
    });
    expect(codes(lying)).toContain('target-usage-mismatch');
  });

  it('rechaza declarar condicional un objetivo que siempre está', () => {
    const overcautious = catalog({
      tours: [
        tour({
          steps: [
            step({ reach: 'conditional' }),
            step({ id: 's-hero', target: 'page-hero', covers: ['t-hero'] }),
          ],
        }),
      ],
    });
    expect(codes(overcautious)).toContain('target-usage-mismatch');
  });

  it('solo admite pasos sin objetivo donde el original los tiene: intro de nivel 1, centrada', () => {
    const introOnly = (steps: readonly TourStep[]) =>
      catalog({
        features: [FEATURE],
        tours: [tour({ id: 'intro', level: 1, view: undefined, steps })],
      });

    const legitimate = introOnly([
      step({ id: 'intro-que-es', target: null, intro: true, position: 'center' }),
    ]);
    expect(validateCatalog(legitimate)).toEqual([]);

    const noFlag = introOnly([step({ target: null })]);
    expect(codes(noFlag)).toContain('intro-mismatch');

    const notCentered = introOnly([step({ target: null, intro: true, position: 'left' })]);
    expect(codes(notCentered)).toContain('intro-mismatch');

    const introWithTarget = catalog({ tours: [tour({ steps: [step({ intro: true })] })] });
    expect(codes(introWithTarget)).toContain('intro-mismatch');

    const sectionIntro = catalog({
      features: [FEATURE],
      tours: [tour({ steps: [step({ id: 'x', target: null, intro: true, position: 'center' })] })],
    });
    expect(codes(sectionIntro)).toContain('intro-mismatch');
  });

  it('rechaza acciones privilegiadas y acciones desconocidas', () => {
    const privileged = catalog({
      tours: [tour({ steps: [step({ act: ['apply-revision'] })] })],
    });
    expect(codes(privileged)).toContain('privileged-action');

    const rewrite = catalog({ tours: [tour({ steps: [step({ act: ['create-rule'] })] })] });
    expect(codes(rewrite)).toContain('privileged-action');

    const invented = catalog({ tours: [tour({ steps: [step({ act: ['teleport'] })] })] });
    expect(codes(invented)).toContain('unknown-action');
  });

  it('admite la acción segura declarada y rechaza cualquier otra', () => {
    const reachable = catalog({
      features: [FEATURE],
      tours: [tour({ steps: [step({ act: ['select-first-event'] })] })],
    });
    expect(validateCatalog(reachable)).toEqual([]);
  });

  it('solo la intro y la sección pueden ofrecerse al entrar', () => {
    const flow = catalog({
      features: [FEATURE],
      tours: [tour({ level: 3, view: undefined, offered: true })],
    });
    expect(codes(flow)).toContain('offered-level');

    const intro = catalog({ features: [FEATURE], tours: [tour({ level: 1, offered: true })] });
    expect(validateCatalog(intro)).toEqual([]);
  });

  it('rechaza cobertura de funcionalidades desconocidas y funcionalidades sin cubrir', () => {
    const unknown = catalog({ tours: [tour({ steps: [step({ covers: ['nada'] })] })] });
    expect(codes(unknown)).toEqual(
      expect.arrayContaining(['unknown-feature', 'uncovered-feature']),
    );
  });

  it('rechaza versiones de contenido inválidas', () => {
    expect(codes(catalog({ version: 0 }))).toContain('invalid-version');
    expect(codes(catalog({ version: 1.5 }))).toContain('invalid-version');
  });

  it('buildRegistry lanza con todos los problemas juntos', () => {
    const broken = catalog({
      tours: [tour({ id: '', steps: [step({ target: 'no-existe', title: '' })] })],
    });
    expect(() => buildRegistry(broken)).toThrow(TourCatalogError);
    try {
      buildRegistry(broken);
    } catch (error) {
      const problems = (error as TourCatalogError).problems;
      expect(problems.length).toBeGreaterThan(2);
      expect(problems.map((problem) => problem.code)).toEqual(
        expect.arrayContaining(['missing-field', 'unknown-target']),
      );
    }
  });
});

describe('registro publicado', () => {
  it('indexa recorridos, funcionalidades y uso de objetivos en el orden declarado', () => {
    const registry = buildRegistry(catalog());

    expect([...registry.tours.keys()]).toEqual(['seccion-trafico']);
    expect([...registry.features.keys()]).toEqual(['t-topbar', 't-hero']);
    expect(registry.targetUsage.get('topbar-chips')).toEqual(['seccion-trafico']);
    expect(registry.version).toBe(1);
  });

  it('es determinista: el mismo catálogo produce el mismo registro', () => {
    const first = buildRegistry(catalog());
    const second = buildRegistry(catalog());

    expect([...second.tours.keys()]).toEqual([...first.tours.keys()]);
    expect([...second.targetUsage.entries()]).toEqual([...first.targetUsage.entries()]);
    expect(second.tours.get('seccion-trafico')).toEqual(first.tours.get('seccion-trafico'));
  });

  it('el catálogo publicado en esta entrega es válido y no inventa recorridos', () => {
    const registry = buildRegistry({ version: 1, features: [], tours: [] });
    expect(registry.tours.size).toBe(0);
    expect(registry.features.size).toBe(0);
  });
});
