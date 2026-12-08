import type { ReactNode } from 'react';

import { cx } from '../../../lib/cx';
import { Spinner } from '../Spinner/Spinner';
import styles from './Loading.module.css';

export interface LoadingProps {
  /** Texto visible: describe exactamente qué se está consultando. */
  label?: string;
  /** Detalle secundario opcional (por ejemplo, el endpoint consultado). */
  detail?: string;
  inline?: boolean;
  children?: ReactNode;
  className?: string;
}

/** Bloque de espera: spinner + texto. Se usa mientras una consulta está en curso. */
export function Loading({
  label = 'Cargando…',
  detail,
  inline = false,
  children,
  className,
}: LoadingProps) {
  return (
    <div
      className={cx(styles.loading, inline && styles.inline, className)}
      role="status"
      aria-live="polite"
    >
      <Spinner label={label} size={inline ? 'sm' : 'md'} decorative />
      <div className={styles.text}>
        <p className={styles.label}>{label}</p>
        {detail ? <p className={styles.detail}>{detail}</p> : null}
      </div>
      {children}
    </div>
  );
}
