import { useId, useState } from 'react';

import { cx } from '../../../lib/cx';
import { Icon } from '../Icon/Icon';
import styles from './MultiSelect.module.css';

export interface MultiSelectOption {
  value: string;
  label: string;
}

export interface MultiSelectProps {
  label: string;
  options: MultiSelectOption[];
  /** Valores seleccionados, en el orden en que se eligieron. */
  values: string[];
  /** Recibe la selección completa resultante: añadir o quitar. */
  onChange: (values: string[]) => void;
  placeholder?: string;
  hint?: string;
  error?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

/**
 * Selección múltiple con etiquetas retirables. El despliegue se anuncia con
 * `aria-expanded` y cada opción es una casilla nativa; las etiquetas retiradas
 * son botones reales, de modo que teclado y lectores de pantalla funcionan sin
 * reimplementar controles.
 */
export function MultiSelect({
  label,
  options,
  values,
  onChange,
  placeholder = 'Ninguno seleccionado',
  hint,
  error,
  disabled = false,
  id,
  className,
}: MultiSelectProps) {
  const generated = useId();
  const baseId = id ?? `multiselect-${generated}`;
  const labelId = `${baseId}-label`;
  const listId = `${baseId}-list`;
  const hintId = `${baseId}-hint`;
  const errorId = `${baseId}-error`;
  const [open, setOpen] = useState(false);

  const selected = values
    .map((value) => options.find((option) => option.value === value))
    .filter((option): option is MultiSelectOption => option !== undefined);

  const toggle = (value: string) => {
    onChange(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  };

  const describedBy =
    [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;

  return (
    <div className={cx(styles.field, className)}>
      <span className={styles.label} id={labelId}>
        {label}
      </span>
      <div className={cx(styles.box, error ? styles.invalid : undefined)}>
        <div className={styles.control}>
          {selected.length > 0 ? (
            <ul className={styles.tags} aria-label={`${label} seleccionados`}>
              {selected.map((option) => (
                <li key={option.value} className={styles.tag}>
                  <span className={styles.tagText}>{option.label}</span>
                  <button
                    type="button"
                    className={styles.remove}
                    aria-label={`Quitar ${option.label}`}
                    disabled={disabled}
                    onClick={() => toggle(option.value)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <button
            type="button"
            className={styles.toggle}
            aria-expanded={open}
            aria-controls={listId}
            aria-labelledby={labelId}
            aria-describedby={describedBy}
            disabled={disabled}
            onClick={() => setOpen((current) => !current)}
          >
            {selected.length === 0 ? (
              <span className={styles.placeholder}>{placeholder}</span>
            ) : null}
            <Icon name="chevron" size="xs" className={cx(styles.caret, open && styles.caretOpen)} />
          </button>
        </div>
        {open ? (
          <ul className={styles.list} id={listId} aria-labelledby={labelId}>
            {options.map((option) => {
              const checked = values.includes(option.value);
              return (
                <li key={option.value}>
                  <label className={cx(styles.option, checked && styles.optionChecked)}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(option.value)}
                      className={styles.checkbox}
                    />
                    <span>{option.label}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
      {hint ? (
        <p className={styles.hint} id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className={styles.error} id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
