import type { ReactNode } from 'react';

import { cx } from '../../../lib/cx';
import { Icon, type IconName } from '../Icon/Icon';
import styles from './EmptyState.module.css';

export interface EmptyStateProps {
  /** Qué falta, en una frase. */
  title: string;
  /** Por qué está vacío y qué hacer; nunca un texto genérico tipo «no hay datos». */
  description?: string;
  /** Acción disponible, ya construida por la página. */
  action?: ReactNode;
  icon?: IconName;
  className?: string;
}

/** Estado vacío honesto: describe la ausencia real, no simula contenido. */
export function EmptyState({
  title,
  description,
  action,
  icon = 'grid',
  className,
}: EmptyStateProps) {
  return (
    <div className={cx(styles.empty, className)}>
      <Icon name={icon} size="lg" className={styles.icon} />
      <p className={styles.title}>{title}</p>
      {description ? <p className={styles.description}>{description}</p> : null}
      {action ? <div className={styles.action}>{action}</div> : null}
    </div>
  );
}
