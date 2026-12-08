import type { ReactNode } from 'react';

import { Topbar } from '../Topbar/Topbar';
import styles from './PageFrame.module.css';

export interface PageFrameProps {
  readonly view: string;
  readonly chips?: ReactNode;
  readonly children: ReactNode;
}

/**
 * Marco de una vista: cabecera con chips y el contenido apilado con el mismo ritmo vertical que
 * `[data-testid="stVerticalBlock"] { gap: 0.9rem }` del baseline.
 */
export function PageFrame({ view, chips, children }: PageFrameProps) {
  return (
    <>
      <Topbar view={view}>{chips}</Topbar>
      <div className={styles.stack}>{children}</div>
    </>
  );
}
