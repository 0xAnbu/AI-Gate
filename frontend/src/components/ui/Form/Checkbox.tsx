import styles from './Form.module.css';

export interface CheckboxProps {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly testId?: string;
}

/** Casilla de confirmación (`st.checkbox`): reconocimiento explícito, nunca premarcada. */
export function Checkbox({ label, checked, onChange, testId }: CheckboxProps) {
  return (
    <label className={styles.checkbox}>
      <input
        className={styles.checkboxInput}
        type="checkbox"
        checked={checked}
        data-testid={testId}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}
