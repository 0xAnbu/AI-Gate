import type { ReactNode } from 'react';

import { cx } from '../../../lib/cx';
import { Icon, type IconName } from '../Icon/Icon';
import styles from './Alert.module.css';

export type AlertTone = 'info' | 'success' | 'warning' | 'error';

const ICON_BY_TONE: Record<AlertTone, IconName> = {
  info: 'alert',
  success: 'check',
  warning: 'alert',
  error: 'ban',
};

export interface AlertProps {
  children: ReactNode;
  tone?: AlertTone;
  title?: ReactNode;
  className?: string;
}

/**
 * Aviso textual con borde semántico. `error` se anuncia de inmediato
 * (`role="alert"`); el resto se anuncia como estado (`role="status"`).
 */
export function Alert({ children, tone = 'info', title, className }: AlertProps) {
  const assertive = tone === 'error';
  return (
    <div
      className={cx(styles.alert, styles[tone], className)}
      data-tone={tone}
      role={assertive ? 'alert' : 'status'}
    >
      <Icon name={ICON_BY_TONE[tone]} size="sm" className={styles.icon} />
      <div className={styles.content}>
        {title !== undefined ? <p className={styles.title}>{title}</p> : null}
        <div className={styles.body}>{children}</div>
      </div>
    </div>
  );
}
