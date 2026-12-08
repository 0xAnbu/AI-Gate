import type { ReactNode } from 'react';

import { Topbar } from '../Topbar/Topbar';
import styles from './PageFrame.module.css';

export interface PageFrameProps {
  readonly view: string;
  readonly chips?: ReactNode;
  /** Anclaje semántico del bloque de chips de esta vista (`topbar-chips`, `rules-chips`). */
  readonly chipsTourId?: string;
  readonly children: ReactNode;
}

/** Motivo publicado por el control de ayuda: la superficie existe en el baseline pero no aquí. */
export const TOUR_HELP_UNAVAILABLE =
  'Centro de ayuda no disponible: los tutoriales interactivos (E10) se migran en T05.';

/**
 * Marco de una vista: cabecera con chips y el contenido apilado con el mismo ritmo vertical que
 * `[data-testid="stVerticalBlock"] { gap: 0.9rem }` del baseline.
 *
 * Incluye el botón de ayuda contextual del baseline (`.tour-help`) en su estado **no disponible**:
 * el centro de ayuda depende del motor de tutoriales, que esta entrega no migra, y un estado
 * declarado no se simula.
 */
export function PageFrame({ view, chips, chipsTourId, children }: PageFrameProps) {
  return (
    <>
      <Topbar view={view} tourId={chipsTourId}>
        {chips}
      </Topbar>
      <div className={styles.stack}>{children}</div>
      <button
        type="button"
        className={styles.help}
        data-testid="tour-help"
        data-tour-id="tour-help"
        aria-label="Centro de ayuda (no disponible)"
        aria-disabled="true"
        title={TOUR_HELP_UNAVAILABLE}
        disabled
      >
        ?
      </button>
    </>
  );
}
