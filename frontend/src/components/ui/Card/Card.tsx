import type { ReactNode } from 'react';

import { cx } from '../../../lib/cx';
import styles from './Card.module.css';

export type CardSurface = 'panel' | 'panel-side' | 'metric' | 'plain';

export interface CardProps {
  children: ReactNode;
  /** Título de la superficie; si falta, la tarjeta es solo un contenedor. */
  title?: ReactNode;
  subtitle?: ReactNode;
  /** Acciones alineadas a la derecha de la cabecera. */
  tools?: ReactNode;
  footer?: ReactNode;
  /** Variante textil: cada una usa un recorte distinto del mismo tejido. */
  surface?: CardSurface;
  className?: string;
  id?: string;
}

/**
 * Superficie textil con cabecera opcional. No interpreta su contenido: recibe
 * nodos ya construidos y los coloca en las capas del sistema de diseño.
 */
export function Card({
  children,
  title,
  subtitle,
  tools,
  footer,
  surface = 'panel',
  className,
  id,
}: CardProps) {
  const hasHeader = title !== undefined || subtitle !== undefined || tools !== undefined;
  return (
    <section
      id={id}
      className={cx(styles.card, styles[surface], className)}
      data-surface={surface}
      aria-label={typeof title === 'string' ? title : undefined}
    >
      {hasHeader ? (
        <header className={styles.head}>
          <div className={styles.headText}>
            {title !== undefined ? <h2 className={styles.title}>{title}</h2> : null}
            {subtitle !== undefined ? <p className={styles.subtitle}>{subtitle}</p> : null}
          </div>
          {tools !== undefined ? <div className={styles.tools}>{tools}</div> : null}
        </header>
      ) : null}
      <div className={styles.body}>{children}</div>
      {footer !== undefined ? <footer className={styles.footer}>{footer}</footer> : null}
    </section>
  );
}
