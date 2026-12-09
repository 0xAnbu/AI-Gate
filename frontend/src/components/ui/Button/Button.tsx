import type { ReactNode } from 'react';

import { cx } from '../../../presentation/cx';
import { Icon, type IconName } from '../Icon/Icon';
import styles from './Button.module.css';

export interface ButtonProps {
  readonly children: ReactNode;
  readonly onClick?: () => void;
  readonly variant?: 'primary' | 'secondary' | 'tertiary';
  readonly type?: 'button' | 'submit';
  readonly disabled?: boolean;
  readonly icon?: IconName;
  /** Ocupa el ancho de su columna (`use_container_width=True` del baseline). */
  readonly block?: boolean;
  /** Motivo visible del botón deshabilitado, o del efecto de la acción. */
  readonly title?: string;
  readonly testId?: string;
  /** Anclaje semántico del tutorial (`data-tour-id`). */
  readonly tourId?: string;
}

/**
 * Botón de la consola (`[data-testid^="stBaseButton-"]` de `aigate.css`).
 *
 * Mantiene las tres cosas que el baseline garantiza además del color: `disabled` atenuado sin
 * desaparecer, realce `:hover` y anillo de foco visible.
 */
export function Button({
  children,
  onClick,
  variant = 'secondary',
  type = 'button',
  disabled = false,
  icon,
  block = false,
  title,
  testId,
  tourId,
}: ButtonProps) {
  return (
    <button
      className={cx(styles.button, styles[variant], block && styles.block)}
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      data-testid={testId}
      data-tour-id={tourId}
    >
      {icon === undefined ? null : <Icon name={icon} size={15} />}
      {children}
    </button>
  );
}
