import styles from './Form.module.css';

export interface CheckboxProps {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly testId?: string;
  readonly tourId?: string;
  readonly disabled?: boolean;
}

/** Casilla de confirmación (`st.checkbox`): reconocimiento explícito, nunca premarcada. */
export function Checkbox({ label, checked, onChange, testId, tourId, disabled }: CheckboxProps) {
  return (
    <label className={styles.checkbox}>
      <input
        className={styles.checkboxInput}
        type="checkbox"
        checked={checked}
        data-testid={testId}
        data-tour-id={tourId}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}
