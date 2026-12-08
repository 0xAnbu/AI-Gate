import type { ReactNode } from 'react';

import { Icon } from '../Icon/Icon';
import styles from './Expander.module.css';

export interface ExpanderProps {
  /** Texto del resumen, tal como lo nombra el baseline («Traza de evaluación», …). */
  readonly summary: string;
  readonly defaultOpen?: boolean;
  readonly testId?: string;
  /** Anclaje semántico del tutorial (`data-tour-id`). */
  readonly tourId?: string;
  readonly children: ReactNode;
}

/**
 * Desplegable (`st.expander` del baseline).
 *
 * `details`/`summary` nativos: teclado, foco y anuncio salen del navegador, y el estado abierto
 * es del usuario, no de la aplicación. No usa `useState` a propósito: un desplegable que se
 * cierra solo al llegar datos nuevos es un defecto, no una función.
 */
export function Expander({
  summary,
  defaultOpen = false,
  testId,
  tourId,
  children,
}: ExpanderProps) {
  return (
    <details
      className={styles.expander}
      open={defaultOpen}
      data-testid={testId}
      data-tour-id={tourId}
    >
      <summary className={styles.summary}>
        <Icon name="chevron" size={13} />
        <span>{summary}</span>
      </summary>
      <div className={styles.content}>{children}</div>
    </details>
  );
}
