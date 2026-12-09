import { describe, expect, it } from 'vitest';

import { nextOffer } from './offer';
import { buildRegistry } from './registry';
import { emptyProgress, type TourProgress } from './storage';
import type { TourCatalog } from './types';

/**
 * Reglas del ofrecimiento de primer acceso, sin DOM ni temporizadores: qué se ofrece, en qué orden
 * y qué no se ofrece nunca (`tour_runtime.js:378-403`).
 */
const CATALOG: TourCatalog = {
  version: 7,
  features: [{ id: 'f', label: 'Funcionalidad', view: 'trafico' }],
  tours: [
    {
      id: 'intro',
      level: 1,
      title: 'Primeros pasos',
      section: 'Introducción',
      summary: 'Introducción.',
      offered: true,
      steps: [
        {
          id: 'i',
          title: 'Intro',
          body: 'Intro.',
          section: 'Introducción',
          view: 'trafico',
          target: 'topbar-chips',
          covers: ['f'],
        },
      ],
    },
    {
      id: 'seccion-trafico',
      level: 2,
      title: 'Vista Tráfico',
      section: 'Tráfico',
      summary: 'Tráfico.',
      view: 'trafico',
      offered: true,
      steps: [
        {
          id: 't',
          title: 'Tráfico',
          body: 'Tráfico.',
          section: 'Tráfico',
          view: 'trafico',
          target: 'topbar-chips',
          covers: ['f'],
        },
      ],
    },
    {
      id: 'flujo',
      level: 3,
      title: 'Flujo',
      section: 'Flujo',
      summary: 'Flujo.',
      view: 'trafico',
      steps: [
        {
          id: 'x',
          title: 'Flujo',
          body: 'Flujo.',
          section: 'Flujo',
          view: 'trafico',
          target: 'topbar-chips',
          covers: ['f'],
        },
      ],
    },
  ],
};

const REGISTRY = buildRegistry(CATALOG);

function progress(tours: TourProgress['tours']): TourProgress {
  return { ...emptyProgress(CATALOG.version), tours };
}

describe('ofrecimiento de primer acceso', () => {
  it('ofrece la introducción antes que la sección, incluso dentro de la sección', () => {
    expect(nextOffer(REGISTRY, progress({}), 'trafico')?.id).toBe('intro');
    expect(nextOffer(REGISTRY, progress({}), null)?.id).toBe('intro');
  });

  it('ofrece la sección de la vista actual cuando la introducción ya se ofreció', () => {
    const done = progress({ intro: { status: 'skipped', step: 0, offered: true } });
    expect(nextOffer(REGISTRY, done, 'trafico')?.id).toBe('seccion-trafico');
    // Una vista sin tutorial de sección no ofrece nada.
    expect(nextOffer(REGISTRY, done, 'reglas')).toBeNull();
    expect(nextOffer(REGISTRY, done, null)).toBeNull();
  });

  it('no repite lo ofrecido, ni ofrece lo pausado o terminado, ni un flujo de trabajo', () => {
    expect(
      nextOffer(
        REGISTRY,
        progress({
          intro: { status: 'skipped', step: 0, offered: true },
          'seccion-trafico': { status: 'skipped', step: 0, offered: true },
        }),
        'trafico',
      ),
    ).toBeNull();
    expect(
      nextOffer(
        REGISTRY,
        progress({
          intro: { status: 'finished', step: 0, offered: true },
          'seccion-trafico': { status: 'paused', step: 0, offered: true },
        }),
        'trafico',
      ),
    ).toBeNull();
    // Ningún recorrido de nivel 3 entra en el ofrecimiento, ni siquiera con el progreso vacío.
    const offered = [...REGISTRY.tours.values()].filter((tour) => tour.offered === true);
    expect(offered.map((tour) => tour.level)).toEqual([1, 2]);
  });
});
