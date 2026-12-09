import type { ReactNode } from 'react';

import { cx } from '../../../presentation/cx';
import { Icon, type IconName } from '../Icon/Icon';
import styles from './Callout.module.css';

export type CalloutTone = 'info' | 'ok' | 'warn' | 'fail';

const ICONS: Readonly<Record<CalloutTone, IconName>> = {
  info: 'alert',
  ok: 'check',
  warn: 'alert',
  fail: 'ban',
};

export interface CalloutProps {
  readonly tone?: CalloutTone;
  readonly title?: string;
  /** `alert` cuando el aviso informa de un fallo; `status` en el resto. */
  readonly role?: 'alert' | 'status';
  readonly children: ReactNode;
}

/**
 * Aviso en línea (`theme.callout`: info/ok/warn/fail).
 *
 * El tono va con icono **y** texto: el color nunca es la única señal, que es la garantía de
 * accesibilidad del sistema de diseño.
 */
export function Callout({ tone = 'info', title, role = 'status', children }: CalloutProps) {
  return (
    <div className={cx(styles.callout, styles[tone])} role={role}>
      <Icon name={ICONS[tone]} size={16} />
      <div className={styles.content}>
        {title === undefined ? null : <p className={styles.title}>{title}</p>}
        <div className={styles.detail}>{children}</div>
      </div>
    </div>
  );
}
