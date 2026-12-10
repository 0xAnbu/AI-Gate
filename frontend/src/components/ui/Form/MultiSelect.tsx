import { useEffect, useId, useRef, useState } from 'react';

import { Field } from './Field';
import styles from './Form.module.css';

export interface MultiSelectProps {
  readonly label: string;
  /** Opciones publicadas por el servidor; `[]` deja el campo vacío (= todos). */
  readonly options: readonly string[];
  readonly values: readonly string[];
  readonly onChange: (values: readonly string[]) => void;
  /** Texto del campo vacío (`placeholder="Todos"` del baseline). */
  readonly placeholder?: string;
  readonly help?: string;
  /** Error del contrato para esta dimensión de selectores (`error.fields`). */
  readonly error?: string;
  readonly disabled?: boolean;
  readonly testId?: string;
}

/**
 * Selector múltiple por facetas (`st.multiselect`).
 *
 * Sin selección no filtra nada. La caja es un `div` con `role="combobox"` —igual que el
 * multiselect de react-aria que usa el baseline— porque contiene botones para quitar cada
 * etiqueta: un `button` dentro de otro `button` sería marcado inválido. Se abre con clic,
 * Enter o Espacio, se cierra con Escape o al pulsar fuera, y el foco vuelve a la caja.
 */
export function MultiSelect({
  label,
  options,
  values,
  onChange,
  placeholder = 'Todos',
  help,
  error,
  disabled = false,
  testId,
}: MultiSelectProps) {
  const fieldId = `multi-${useId()}`;
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent): void {
      if (root.current !== null && !root.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  function toggle(option: string): void {
    onChange(
      values.includes(option) ? values.filter((value) => value !== option) : [...values, option],
    );
  }

  return (
    <Field labelId={`${fieldId}-label`} label={label} help={help} error={error}>
      <div className={styles.field} ref={root}>
        <div
          className={styles.multi}
          role="combobox"
          tabIndex={disabled ? -1 : 0}
          aria-labelledby={`${fieldId}-label`}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-disabled={disabled}
          aria-invalid={error !== undefined}
          aria-describedby={error === undefined ? undefined : `${fieldId}-label-error`}
          data-testid={testId}
          onClick={() => {
            if (!disabled) setOpen((current) => !current);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              if (!disabled) setOpen((current) => !current);
            }
            if (event.key === 'Escape' && open) setOpen(false);
          }}
        >
          <span className={styles.tags}>
            {values.length === 0 ? (
              <span className={styles.placeholder}>{placeholder}</span>
            ) : (
              values.map((value) => (
                <span key={value} className={styles.tag}>
                  <span className={styles.tagLabel}>{value}</span>
                  <button
                    type="button"
                    className={styles.tagButton}
                    aria-label={`Quitar ${value}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggle(value);
                    }}
                  >
                    ×
                  </button>
                </span>
              ))
            )}
          </span>
        </div>
        {open ? (
          <div className={styles.popover}>
            <ul
              className={styles.options}
              role="listbox"
              aria-multiselectable="true"
              aria-label={label}
            >
              {options.map((option) => (
                <li key={option}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={values.includes(option)}
                    className={styles.option}
                    onClick={() => toggle(option)}
                  >
                    <span className={styles.check} aria-hidden="true">
                      {values.includes(option) ? '✓' : ''}
                    </span>
                    {option}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Field>
  );
}
