import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { cx } from '../../../lib/cx';
import { Icon, type IconName } from '../Icon/Icon';
import styles from './Button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'net';
export type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'className' | 'children'
> {
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Muestra el indicador de carga y bloquea la acción mientras dura. */
  loading?: boolean;
  /** Ocupa todo el ancho disponible. */
  block?: boolean;
  icon?: IconName;
  className?: string;
}

/**
 * Botón textil del sistema. Solo comunica intención mediante `onClick`: no
 * conoce la API, no navega y no decide si la acción es admisible (el backend
 * vuelve a comprobarlo siempre).
 */
export function Button({
  children,
  variant = 'secondary',
  size = 'md',
  loading = false,
  block = false,
  icon,
  type = 'button',
  disabled = false,
  className,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-variant={variant}
      className={cx(styles.button, styles[variant], styles[size], block && styles.block, className)}
    >
      {icon ? <Icon name={icon} size="sm" /> : null}
      <span className={styles.label}>{children}</span>
      {loading ? <span className={styles.loading} aria-hidden="true" /> : null}
    </button>
  );
}
