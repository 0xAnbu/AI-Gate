import { useId } from 'react';

import { Field } from './Field';
import styles from './Form.module.css';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

export interface SelectProps {
  readonly label: string;
  readonly options: readonly SelectOption[];
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly help?: string;
  readonly error?: string;
  readonly disabled?: boolean;
  readonly testId?: string;
  readonly tourId?: string;
}

/**
 * Selector de una opción (`st.selectbox`).
 *
 * `select` nativo con el aspecto del prototipo (`.sel`: 40 px, radio 8, caret propio). El
 * baseline usaba el combobox de react-aria porque la consola heredada lo imponía; aquí el control nativo da
 * el mismo contrato de teclado y anuncio con menos piezas. Las opciones son el texto exacto de
 * la API: no se reetiquetan ni se reordenan.
 */
export function Select({
  label,
  options,
  value,
  onChange,
  help,
  error,
  disabled = false,
  testId,
  tourId,
}: SelectProps) {
  const fieldId = `select-${useId()}`;
  return (
    <Field labelId={`${fieldId}-label`} htmlFor={fieldId} label={label} help={help} error={error}>
      <span className={styles.selectWrap}>
        <select
          id={fieldId}
          className={`${styles.control} ${styles.select}`}
          value={value}
          disabled={disabled}
          data-testid={testId}
          data-tour-id={tourId}
          aria-invalid={error !== undefined}
          aria-describedby={error === undefined ? undefined : `${fieldId}-label-error`}
          onChange={(event) => onChange(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </span>
    </Field>
  );
}
