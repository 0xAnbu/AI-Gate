import type { ReactNode } from 'react';

import { cx } from '../../../presentation/cx';
import { Icon, type IconName } from '../Icon/Icon';
import styles from './Button.module.css';

export interface ButtonProps {
  readonly children: ReactNode;
  readonly onClick?: () => void;
  readonly variant?: 'primary' | 'secondary';
  readonly type?: 'button' | 'submit';
  readonly disabled?: boolean;
  readonly icon?: IconName;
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
}: ButtonProps) {
  return (
    <button
      className={cx(styles.button, styles[variant])}
      type={type}
      onClick={onClick}
      disabled={disabled}
    >
      {icon === undefined ? null : <Icon name={icon} size={15} />}
      {children}
    </button>
  );
}
