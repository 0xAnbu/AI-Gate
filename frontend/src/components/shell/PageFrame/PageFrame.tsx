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

/**
 * Marco de una vista: cabecera con chips y el contenido apilado con el mismo ritmo vertical que
 * `[data-testid="stVerticalBlock"] { gap: 0.9rem }` del baseline.
 *
 * El botón de ayuda contextual (`.tour-help`) ya no vive aquí: lo publica el motor de tutoriales
 * (`TourHelp`, montado en el marco) porque necesita el registro de recorridos. Su geometría es la
 * misma, así que el marco no cambia.
 */
export function PageFrame({ view, chips, chipsTourId, children }: PageFrameProps) {
  return (
    <>
      <Topbar view={view} tourId={chipsTourId}>
        {chips}
      </Topbar>
      <div className={styles.stack}>{children}</div>
    </>
  );
}
