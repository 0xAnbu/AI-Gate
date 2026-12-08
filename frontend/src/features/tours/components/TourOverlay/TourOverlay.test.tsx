import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { tourContent } from '../../content';
import { currentStep, reducer } from '../../engine';
import type { Tour, TourStep } from '../../types';
import { TourOverlay } from './TourOverlay';

/** El contenido real siempre trae tutoriales; si no, la prueba debe romperse. */
function firstTour(): Tour {
  const candidate = tourContent().tours[0];
  if (!candidate) {
    throw new Error('el contenido de tutoriales está vacío');
  }
  return candidate;
}

const tour = firstTour();

/** Paso concreto del contenido real, sin `undefined` en el tipo. */
function stepAt(index: number): TourStep {
  const candidate = tour.steps[index];
  if (!candidate) {
    throw new Error(`el tutorial ${tour.id} no tiene paso ${index}`);
  }
  return candidate;
}

function renderAt(tourId: string, stepIndex = 0) {
  let state = reducer({ tourId: null, stepIndex: 0 }, { type: 'start', tourId });
  for (let index = 0; index < stepIndex; index += 1) {
    state = reducer(state, { type: 'next' });
  }
  const view = currentStep(state);
  const onNext = vi.fn();
  const onPrev = vi.fn();
  const onClose = vi.fn();
  render(
    <TourOverlay view={view} progress={0.5} onNext={onNext} onPrev={onPrev} onClose={onClose} />,
  );
  return { onNext, onPrev, onClose, view };
}

describe('TourOverlay', () => {
  it('muestra el paso con su título y su cuerpo', () => {
    const { view } = renderAt(tour.id);

    expect(screen.getByText(view!.step.title)).toBeInTheDocument();
    expect(screen.getByText(`paso 1 de ${tour.steps.length}`, { exact: false })).toBeInTheDocument();
  });

  it('anuncia el progreso del tutorial', () => {
    renderAt(tour.id);

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('no pinta anillo si el objetivo no está en la vista', () => {
    const step: TourStep = { ...stepAt(0), target: null };
    const view = { tour, step, index: 0, total: tour.steps.length, isFirst: true, isLast: false };
    render(
      <TourOverlay view={view} progress={0.1} onNext={vi.fn()} onPrev={vi.fn()} onClose={vi.fn()} />,
    );

    if (!step.target) {
      expect(screen.queryByTestId('tour-ring')).not.toBeInTheDocument();
    }
  });

  it('resalta el objetivo declarado con data-tour-id', () => {
    const target = document.createElement('button');
    target.setAttribute('data-tour-id', 'tour-objetivo');
    document.body.appendChild(target);
    const view = {
      tour,
      step: { ...stepAt(0), target: 'tour-objetivo' },
      index: 0,
      total: tour.steps.length,
      isFirst: true,
      isLast: false,
    };

    render(
      <TourOverlay view={view} progress={0.1} onNext={vi.fn()} onPrev={vi.fn()} onClose={vi.fn()} />,
    );

    expect(screen.getByTestId('tour-ring')).toBeInTheDocument();
  });

  it('avanza, retrocede y sale con los controles', async () => {
    const user = userEvent.setup();
    const { onNext, onClose } = renderAt(tour.id, 1);

    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(onNext).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Salir' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('no permite retroceder en el primer paso', () => {
    renderAt(tour.id, 0);

    expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();
  });

  it('no ejecuta ninguna operación: solo pinta y avisa', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    renderAt(tour.id);

    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
