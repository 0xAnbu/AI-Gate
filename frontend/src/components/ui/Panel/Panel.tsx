import type { ReactNode } from 'react';

import { cx } from '../../../presentation/cx';
import styles from './Panel.module.css';

/** Variante textil del panel, la misma que el baseline elige por `st-key-panel-*`. */
export type PanelVariant = 'default' | 'side' | 'events' | 'policy';

export interface PanelProps {
  readonly title: string;
  readonly subtitle?: string;
  /** Herramientas del encabezado (botones, chips), alineadas a la derecha. */
  readonly tools?: ReactNode;
  readonly variant?: PanelVariant;
  /** Ancla de prueba/estilo estable; nunca un `id` que dependa del orden. */
  readonly testId?: string;
  /** Anclaje semántico del tutorial (`data-tour-id`): el panel es objetivo de un paso. */
  readonly tourId?: string;
  readonly children: ReactNode;
}

/**
 * Panel de contenido (`[class*="st-key-panel-"]` y `.panel-head` de `aigate.css`).
 *
 * Misma geometría que el baseline: borde rosado translúcido, radio 12, textura recortada por
 * variante y encabezado con banda textil propia. El título es un `h2` real: la estructura del
 * documento importa para lectores de pantalla y para el arnés visual.
 */
export function Panel({
  title,
  subtitle,
  tools,
  variant = 'default',
  testId,
  tourId,
  children,
}: PanelProps) {
  return (
    <section
      className={cx(styles.panel, styles[variant])}
      data-panel={testId}
      data-tour-id={tourId}
    >
      <header className={styles.head}>
        <div className={styles.titles}>
          <h2 className={styles.title}>{title}</h2>
          {subtitle === undefined ? null : <p className={styles.subtitle}>{subtitle}</p>}
        </div>
        {tools === undefined ? null : <div className={styles.tools}>{tools}</div>}
      </header>
      <div className={styles.body}>{children}</div>
    </section>
  );
}
