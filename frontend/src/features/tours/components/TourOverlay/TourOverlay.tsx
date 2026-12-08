import { useEffect, useState } from 'react';

import { Button } from '../../../../components/ui/Button/Button';
import { Modal } from '../../../../components/ui/Modal/Modal';
import { ProgressBar } from '../../../../components/ui/ProgressBar/ProgressBar';
import { tourContent } from '../../content';
import type { StepView } from '../../engine';
import { highlightStyle, targetRect, type HighlightBox } from '../../registry';
import { renderTourBody } from './body';
import styles from './TourOverlay.module.css';

interface TourOverlayProps {
  view: StepView | null;
  progress: number;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
}

/**
 * Presentación del tutorial: resalta el objetivo declarado (`data-tour-id`) y
 * muestra la tarjeta del paso. El motor decide; aquí solo se pinta.
 *
 * El cuerpo del paso es markup **estático validado al cargar el contenido**
 * (`content.ts` rechaza script, iframes, manejadores inline y `javascript:`),
 * nunca datos del backend.
 */
export function TourOverlay({ view, progress, onNext, onPrev, onClose }: TourOverlayProps) {
  const [ring, setRing] = useState<HighlightBox | null>(null);

  useEffect(() => {
    if (!view) {
      setRing(null);
      return;
    }
    const update = () => {
      const rect = targetRect(view.step.target ?? null);
      setRing(rect ? highlightStyle(rect) : null);
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [view]);

  if (!view) {
    return null;
  }

  const { tour, step, index, total, isFirst, isLast } = view;

  return (
    <>
      {ring ? (
        <div
          className={styles.ring}
          style={ring}
          aria-hidden="true"
          data-testid="tour-ring"
        />
      ) : null}
      <Modal open onClose={onClose} title={`${tour.title} · paso ${index + 1} de ${total}`}>
        <div className={styles.body} data-tour-id="tour-card">
          <ProgressBar value={progress} label={`Progreso del tutorial ${tour.title}`} />
          <h3 className={styles.title}>{step.title}</h3>
          <div className={styles.text}>{renderTourBody(step.body)}</div>
          {step.note ? <p className={styles.note}>{step.note}</p> : null}
          {step.click ? <p className={styles.note}>{tourContent().realActionNotice}</p> : null}
          <div className={styles.actions}>
            <Button variant="ghost" size="sm" onClick={onClose} data-tour-id="tour-skip">
              Salir
            </Button>
            <Button variant="secondary" size="sm" onClick={onPrev} disabled={isFirst}>
              Anterior
            </Button>
            <Button variant="primary" size="sm" onClick={onNext} data-tour-id="tour-next">
              {isLast ? 'Terminar' : 'Siguiente'}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
