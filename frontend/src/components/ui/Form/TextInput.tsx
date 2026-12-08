import { useId } from 'react';

import { Field } from './Field';
import styles from './Form.module.css';

export interface TextInputProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly help?: string;
  readonly error?: string;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly testId?: string;
}

/** Campo de texto (`st.text_input`): una línea, valor controlado por el dueño del formulario. */
export function TextInput({
  label,
  value,
  onChange,
  help,
  error,
  placeholder,
  disabled = false,
  required = false,
  testId,
}: TextInputProps) {
  const generated = useId();
  const fieldId = `text-${generated}`;
  return (
    <Field
      labelId={`${fieldId}-label`}
      htmlFor={fieldId}
      label={label}
      help={help}
      error={error}
      hint={required ? 'obligatorio' : undefined}
    >
      <input
        id={fieldId}
        className={styles.control}
        type="text"
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        required={required}
        data-testid={testId}
        aria-invalid={error !== undefined}
        aria-describedby={error === undefined ? undefined : `${fieldId}-label-error`}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}
