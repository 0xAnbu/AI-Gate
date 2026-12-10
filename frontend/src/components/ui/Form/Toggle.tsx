import { useId } from 'react';

import { Icon } from '../Icon/Icon';
import styles from './Form.module.css';

export interface ToggleProps {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly help?: string;
  /**
   * Motivo por el que el interruptor no se puede cambiar. En un control deshabilitado no hay foco
   * que anuncie el `title` nativo: la causa se publica como descripción accesible y a la vista.
   */
  readonly disabledReason?: string;
  readonly testId?: string;
  /** Anclaje semántico del tutorial (`data-tour-id`): el interruptor es objetivo de un paso. */
  readonly tourId?: string;
}

/**
 * Los cuatro estados que el operador tiene que distinguir de un vistazo: encendido, apagado,
 * encendido no interactivo y apagado no interactivo. Ninguno se confía solo al color: la posición
 * del pulsador dice encendido/apagado, y los dos no interactivos llevan candado y borde discontinuo.
 */
export type ToggleState = 'on' | 'off' | 'on-locked' | 'off-locked';

export function toggleState(checked: boolean, disabled: boolean): ToggleState {
  if (disabled) return checked ? 'on-locked' : 'off-locked';
  return checked ? 'on' : 'off';
}

/**
 * Interruptor de sí/no (`st.toggle`).
 *
 * `role="switch"` con `aria-checked`: el estado se anuncia, no solo se ve. Cuando está
 * deshabilitado se queda visible —el operador necesita saber que la opción existe y por qué no
 * puede usarla—, igual que el baseline. El nombre accesible es solo la etiqueta: el candado y el
 * motivo se declaran aparte, para que el control no cambie de nombre según su estado.
 */
export function Toggle({
  label,
  checked,
  onChange,
  disabled = false,
  help,
  disabledReason,
  testId,
  tourId,
}: ToggleProps) {
  const generated = useId();
  const labelId = `toggle-label-${generated}`;
  const reasonId = `toggle-reason-${generated}`;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-disabled={disabled}
      aria-labelledby={labelId}
      aria-describedby={disabled && disabledReason !== undefined ? reasonId : undefined}
      className={styles.toggle}
      disabled={disabled}
      title={help}
      data-state={toggleState(checked, disabled)}
      data-testid={testId}
      data-tour-id={tourId}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
    >
      <span className={styles.track} aria-hidden="true">
        <span className={styles.knob} />
      </span>
      <span className={styles.toggleLabel} id={labelId}>
        {label}
      </span>
      {disabled ? (
        <span className={styles.toggleLock} aria-hidden="true">
          <Icon name="lock" size={11} />
          no disponible
        </span>
      ) : null}
      {disabled && disabledReason !== undefined ? (
        <span className={styles.toggleReason} id={reasonId}>
          {disabledReason}
        </span>
      ) : null}
    </button>
  );
}
