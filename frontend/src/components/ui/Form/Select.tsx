import { useEffect, useId, useRef, useState } from 'react';

import { cx } from '../../../presentation/cx';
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
 * El desplegable se pinta con el sistema visual de la consola: un `<select>` nativo abre una lista
 * del sistema operativo que ningún CSS alcanza, así que el control es un `combobox` de solo
 * selección —botón + `listbox`, el patrón que ya usa `MultiSelect`— con el mismo contrato de
 * teclado y anuncio: se abre con clic, Enter, Espacio o flechas, se cierra con Escape o al pulsar
 * fuera, y el foco vuelve al disparador. Las opciones son el texto exacto de la API: no se
 * reetiquetan ni se reordenan.
 *
 * Cada opción publica `data-value` y un `data-testid` derivado del campo
 * (`<testId>-option-<valor>`), de modo que elegir un valor no depende del texto visible.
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
  const generated = useId();
  const fieldId = `select-${generated}`;
  const listId = `${fieldId}-listbox`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const selected = options.findIndex((option) => option.value === value);
  const current = options[selected < 0 ? 0 : selected];

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent): void {
      if (root.current !== null && !root.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  // El resaltado del teclado arranca en la opción vigente: abrir y pulsar Enter no cambia el valor.
  useEffect(() => {
    if (open) setActive(selected < 0 ? 0 : selected);
  }, [open, selected]);

  function choose(index: number): void {
    const option = options[index];
    if (option === undefined) return;
    onChange(option.value);
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <Field labelId={`${fieldId}-label`} label={label} help={help} error={error}>
      <div className={styles.selectRoot} ref={root}>
        <button
          type="button"
          id={fieldId}
          ref={trigger}
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-labelledby={`${fieldId}-label`}
          aria-invalid={error !== undefined}
          aria-describedby={error === undefined ? undefined : `${fieldId}-label-error`}
          className={cx(styles.control, styles.selectTrigger)}
          disabled={disabled}
          data-testid={testId}
          data-tour-id={tourId}
          data-open={open ? 'true' : undefined}
          onClick={() => setOpen((current) => !current)}
          onKeyDown={(event) => {
            switch (event.key) {
              case 'ArrowDown':
              case 'ArrowUp': {
                event.preventDefault();
                if (!open) setOpen(true);
                else
                  setActive((index) => {
                    const next = index + (event.key === 'ArrowDown' ? 1 : -1);
                    return Math.min(Math.max(next, 0), options.length - 1);
                  });
                break;
              }
              case 'Home':
              case 'End': {
                if (!open) break;
                event.preventDefault();
                setActive(event.key === 'Home' ? 0 : options.length - 1);
                break;
              }
              case 'Enter':
              case ' ': {
                event.preventDefault();
                if (open) choose(active);
                else setOpen(true);
                break;
              }
              case 'Escape': {
                if (!open) break;
                event.stopPropagation();
                setOpen(false);
                break;
              }
              case 'Tab': {
                if (open) setOpen(false);
                break;
              }
              default:
                break;
            }
          }}
        >
          <span className={styles.selectValue}>{current?.label ?? '—'}</span>
          <span className={styles.selectCaret} aria-hidden="true" />
        </button>
        {open ? (
          <div className={styles.popover}>
            <ul className={styles.options} role="listbox" id={listId} aria-label={label}>
              {options.map((option, index) => (
                <li key={option.value}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={option.value === value}
                    className={cx(styles.option, index === active && styles.optionActive)}
                    data-value={option.value}
                    data-testid={
                      testId === undefined ? undefined : `${testId}-option-${option.value}`
                    }
                    onClick={() => choose(index)}
                    onMouseEnter={() => setActive(index)}
                  >
                    <span className={styles.check} aria-hidden="true">
                      {option.value === value ? '✓' : ''}
                    </span>
                    {option.label}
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
