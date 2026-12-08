import { useId } from 'react';

import { Field } from './Field';
import styles from './Form.module.css';

export interface NumberInputProps {
  readonly label: string;
  readonly value: number;
  readonly onChange: (value: number) => void;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly help?: string;
  readonly error?: string;
  readonly disabled?: boolean;
  readonly testId?: string;
}

/**
 * Campo numérico (`st.number_input`).
 *
 * Recorta a `[min, max]` antes de avisar, pero un campo vacío a medio escribir (`""`) no fuerza
 * nada: no se puede impedir que alguien borre para reescribir. Un valor no numérico no se
 * propaga, así que el formulario nunca recibe `NaN`.
 */
export function NumberInput({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  help,
  error,
  disabled = false,
  testId,
}: NumberInputProps) {
  const fieldId = `number-${useId()}`;
  return (
    <Field labelId={`${fieldId}-label`} htmlFor={fieldId} label={label} help={help} error={error}>
      <input
        id={fieldId}
        className={styles.control}
        type="number"
        value={Number.isFinite(value) ? value : ''}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        data-testid={testId}
        aria-invalid={error !== undefined}
        aria-describedby={error === undefined ? undefined : `${fieldId}-label-error`}
        onChange={(event) => {
          const raw = event.target.value;
          if (raw === '') return;
          const parsed = Number(raw);
          if (!Number.isFinite(parsed)) return;
          onChange(Math.min(max ?? parsed, Math.max(min ?? parsed, parsed)));
        }}
      />
    </Field>
  );
}
