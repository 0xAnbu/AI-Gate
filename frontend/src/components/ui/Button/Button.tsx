import { useId, type ReactNode } from 'react';

import { cx } from '../../../presentation/cx';
import { Icon, type IconName } from '../Icon/Icon';
import { Hint } from '../Tooltip/Tooltip';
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
  /**
   * Motivo del botón deshabilitado, o efecto de la acción. En un botón deshabilitado se pinta en
   * una burbuja propia: el `title` nativo no se muestra en un control deshabilitado, y el control
   * tampoco recibe el puntero ni el foco.
   */
  readonly title?: string;
  readonly testId?: string;
  /** Anclaje semántico del tutorial (`data-tour-id`). */
  readonly tourId?: string;
}

/**
 * Botón de la consola (`[data-testid^="stBaseButton-"]` de `aigate.css`).
 *
 * Mantiene las tres cosas que el baseline garantiza además del color: `disabled` atenuado sin
 * desaparecer, realce `:hover` y anillo de foco visible. Un botón deshabilitado con motivo se
 * envuelve en `Hint`: el motivo tiene que poder leerse aunque el control no acepte eventos.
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
  const hintId = `button-hint-${useId()}`;
  const control = (
    <button
      className={cx(styles.button, styles[variant], block && styles.block)}
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={disabled ? undefined : title}
      aria-describedby={disabled && title !== undefined ? hintId : undefined}
      data-testid={testId}
      data-tour-id={tourId}
    >
      {icon === undefined ? null : <Icon name={icon} size={15} />}
      {children}
    </button>
  );
  // El envoltorio aparece con `title` desde el primer render para que habilitar el botón no remonte
  // el control (perdería el foco); la burbuja solo existe mientras el motivo está vigente.
  return title === undefined ? (
    control
  ) : (
    <Hint
      id={hintId}
      text={disabled ? title : undefined}
      testId={testId === undefined ? undefined : `${testId}-hint`}
    >
      {control}
    </Hint>
  );
}
