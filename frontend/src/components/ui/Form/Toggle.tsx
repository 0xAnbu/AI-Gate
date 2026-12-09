import { cx } from '../../../presentation/cx';
import styles from './Form.module.css';

export interface ToggleProps {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly help?: string;
  readonly testId?: string;
  /** Anclaje semántico del tutorial (`data-tour-id`): el interruptor es objetivo de un paso. */
  readonly tourId?: string;
}

/**
 * Interruptor de sí/no (`st.toggle`).
 *
 * `role="switch"` con `aria-checked`: el estado se anuncia, no solo se ve. Cuando está
 * deshabilitado se queda visible y atenuado —el operador necesita saber que la opción existe y
 * por qué no puede usarla—, igual que el baseline.
 */
export function Toggle({
  label,
  checked,
  onChange,
  disabled = false,
  help,
  testId,
  tourId,
}: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={cx(styles.toggle)}
      disabled={disabled}
      title={help}
      data-testid={testId}
      data-tour-id={tourId}
      onClick={() => onChange(!checked)}
    >
      <span className={styles.track} aria-hidden="true">
        <span className={styles.knob} />
      </span>
      {label}
    </button>
  );
}
