import { describe, expect, it } from 'vitest';

import { buildRegistry } from './registry';
import {
  clearProgress,
  emptyProgress,
  PROGRESS_SCHEMA_VERSION,
  PROGRESS_STORAGE_KEY,
  pruneProgress,
  readProgress,
  withEntry,
  writeProgress,
  type ProgressStorage,
} from './storage';
import type { TourCatalog } from './types';

/** Almacén en memoria con la interfaz que usa el módulo. */
function memoryStorage(initial: Record<string, string> = {}): ProgressStorage & {
  readonly data: Map<string, string>;
} {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const CATALOG: TourCatalog = {
  version: 3,
  features: [{ id: 't-topbar', label: 'Barra superior', view: 'trafico' }],
  tours: [
    {
      id: 'seccion-trafico',
      level: 2,
      title: 'Vista Tráfico',
      section: 'Tráfico',
      summary: 'Fuentes y tabla.',
      view: 'trafico',
      steps: [
        {
          id: 's1',
          title: 'Uno',
          body: 'Cuerpo',
          section: 'Tráfico',
          view: 'trafico',
          target: 'topbar-chips',
          covers: ['t-topbar'],
        },
        {
          id: 's2',
          title: 'Dos',
          body: 'Cuerpo',
          section: 'Tráfico',
          view: 'trafico',
          target: 'page-hero',
        },
      ],
    },
  ],
};

const REGISTRY = buildRegistry(CATALOG);

describe('progreso persistido', () => {
  it('usa una clave versionada y no reutiliza la del baseline', () => {
    expect(PROGRESS_STORAGE_KEY).toBe('aigate.tours.v2');
    expect(PROGRESS_SCHEMA_VERSION).toBe(2);
  });

  it('sin nada guardado devuelve un progreso vacío con el contenido actual', () => {
    expect(readProgress(memoryStorage(), 3)).toEqual(emptyProgress(3));
  });

  it('escribe y vuelve a leer el mismo progreso', () => {
    const storage = memoryStorage();
    const progress = withEntry(emptyProgress(3), 'seccion-trafico', { status: 'paused', step: 1 });

    writeProgress(storage, progress);

    expect(storage.data.has(PROGRESS_STORAGE_KEY)).toBe(true);
    expect(readProgress(storage, 3)).toEqual(progress);
  });

  it('descarta un documento ilegible en lugar de reventar', () => {
    expect(readProgress(memoryStorage({ [PROGRESS_STORAGE_KEY]: '{no json' }), 3)).toEqual(
      emptyProgress(3),
    );
    expect(readProgress(memoryStorage({ [PROGRESS_STORAGE_KEY]: 'null' }), 3)).toEqual(
      emptyProgress(3),
    );
  });

  it('descarta un documento de otro esquema o de otro contenido', () => {
    const otherSchema = JSON.stringify({
      schema: 1,
      content: 3,
      tours: { x: { status: 'paused', step: 0 } },
    });
    const otherContent = JSON.stringify({
      schema: 2,
      content: 2,
      tours: { x: { status: 'paused', step: 0 } },
    });

    expect(readProgress(memoryStorage({ [PROGRESS_STORAGE_KEY]: otherSchema }), 3).tours).toEqual(
      {},
    );
    expect(readProgress(memoryStorage({ [PROGRESS_STORAGE_KEY]: otherContent }), 3).tours).toEqual(
      {},
    );
  });

  it('filtra entradas con estados o pasos imposibles', () => {
    const stored = JSON.stringify({
      schema: 2,
      content: 3,
      tours: {
        bueno: { status: 'paused', step: 1 },
        otroEstado: { status: 'running', step: 0 },
        pasoNegativo: { status: 'paused', step: -1 },
        pasoDecimal: { status: 'paused', step: 1.5 },
        sinPaso: { status: 'finished' },
        basura: 'texto',
      },
    });

    const progress = readProgress(memoryStorage({ [PROGRESS_STORAGE_KEY]: stored }), 3);
    expect(Object.keys(progress.tours)).toEqual(['bueno']);
  });

  it('escribe sin romper cuando el almacén lanza (cuota o navegación privada)', () => {
    const storage: ProgressStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };

    expect(() => writeProgress(storage, emptyProgress(3))).not.toThrow();
    expect(() => clearProgress(storage)).not.toThrow();
  });

  it('borra el progreso por completo', () => {
    const storage = memoryStorage();
    writeProgress(
      storage,
      withEntry(emptyProgress(3), 'seccion-trafico', { status: 'paused', step: 0 }),
    );
    clearProgress(storage);
    expect(storage.data.has(PROGRESS_STORAGE_KEY)).toBe(false);
  });

  it('fija y elimina entradas sin mutar el progreso anterior', () => {
    const base = emptyProgress(3);
    const withOne = withEntry(base, 'seccion-trafico', { status: 'paused', step: 1 });
    const without = withEntry(withOne, 'seccion-trafico', null);

    expect(base.tours).toEqual({});
    expect(withOne.tours['seccion-trafico']).toEqual({ status: 'paused', step: 1 });
    expect(without.tours).toEqual({});
  });
});

describe('poda del progreso que ya no se puede reanudar', () => {
  it('elimina recorridos que no están en el registro', () => {
    const progress = withEntry(emptyProgress(3), 'recorrido-retirado', {
      status: 'paused',
      step: 0,
    });
    expect(pruneProgress(progress, REGISTRY).tours).toEqual({});
  });

  it('elimina pasos fuera de rango en vez de recortarlos', () => {
    const progress = withEntry(emptyProgress(3), 'seccion-trafico', {
      status: 'paused',
      step: 7,
    });
    expect(pruneProgress(progress, REGISTRY).tours).toEqual({});
  });

  it('conserva lo que sigue siendo reanudable', () => {
    const progress = withEntry(emptyProgress(3), 'seccion-trafico', {
      status: 'paused',
      step: 1,
    });
    const pruned = pruneProgress(progress, REGISTRY);
    expect(pruned.tours['seccion-trafico']).toEqual({ status: 'paused', step: 1 });
    expect(pruned).toEqual(progress);
  });
});

describe('marca de ofrecimiento en el progreso', () => {
  it('conserva `offered` y el estado `skipped` del ofrecimiento de primer acceso', () => {
    const storage = memoryStorage();
    writeProgress(storage, {
      schema: PROGRESS_SCHEMA_VERSION,
      content: 1,
      tours: { intro: { status: 'skipped', step: 0, offered: true } },
    });
    expect(readProgress(storage, 1).tours.intro).toEqual({
      status: 'skipped',
      step: 0,
      offered: true,
    });
  });

  it('descarta un estado que no existe y no inventa la marca', () => {
    const storage = memoryStorage({
      [PROGRESS_STORAGE_KEY]: JSON.stringify({
        schema: PROGRESS_SCHEMA_VERSION,
        content: 1,
        tours: { intro: { status: 'started', step: 0 }, otra: { status: 'finished', step: 0 } },
      }),
    });
    const progress = readProgress(storage, 1);
    expect(progress.tours.intro).toBeUndefined();
    expect(progress.tours.otra).toEqual({ status: 'finished', step: 0 });
  });
});
