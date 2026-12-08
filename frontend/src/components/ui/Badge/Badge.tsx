import type { ReactNode } from 'react';

import { cx } from '../../../lib/cx';
import { Icon, type IconName } from '../Icon/Icon';
import styles from './Badge.module.css';

/** Los tonos conservan el significado de seguridad del sistema (DESIGN_SYSTEM §7). */
export type BadgeTone = 'neutral' | 'info' | 'allow' | 'review' | 'alert' | 'block';

export interface BadgeProps {
  children: ReactNode;
  tone?: BadgeTone;
  /** Icono lineal que acompaña al estado: color + texto + icono, nunca solo color. */
  icon?: IconName;
  /** Contorno reforzado; distingue «verificado» de «declarado». */
  solid?: boolean;
  /** Muestra el punto de color. Se desactiva si hay icono. */
  dot?: boolean;
  className?: string;
}

export function Badge({
  children,
  tone = 'neutral',
  icon,
  solid = false,
  dot = true,
  className,
}: BadgeProps) {
  return (
    <span
      className={cx(styles.badge, styles[tone], solid && styles.solid, className)}
      data-tone={tone}
    >
      {icon ? <Icon name={icon} size="xs" /> : dot ? <span className={styles.dot} /> : null}
      <span className={styles.text}>{children}</span>
    </span>
  );
}
