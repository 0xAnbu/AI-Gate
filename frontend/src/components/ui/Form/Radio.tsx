import { useId } from 'react';

import { Tooltip } from '../Tooltip/Tooltip';
import styles from './Form.module.css';

export interface RadioProps {
  readonly legend: string;
  readonly options: readonly string[];
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly name: string;
  /** Ayuda del campo: se muestra en el `?` del extremo de la fila, como el `help=` del baseline. */
  readonly help?: string;
}

/**
 * Opciones excluyentes en fila (`st.radio(horizontal=True)`): `radiogroup` con `radio` nativos.
 *
 * La ayuda es la misma que la del resto de campos —un `?` al final de la fila de la etiqueta,
 * abierto con hover y con foco— y no un `title` que solo aparece al pasar el ratón. El grupo se
 * nombra con `aria-labelledby`, así que el botón de ayuda no contamina el nombre accesible.
 */
export function Radio({ legend, options, value, onChange, name, help }: RadioProps) {
  const legendId = `radio-${useId()}-label`;
  return (
    <div className={styles.field}>
      <div className={styles.labelRow}>
        <span className={styles.label} id={legendId}>
          {legend}
        </span>
        {help === undefined ? null : <Tooltip label={`Ayuda: ${legend}`} text={help} />}
      </div>
      <div className={styles.radioGroup} role="radiogroup" aria-labelledby={legendId}>
        {options.map((option) => (
          <label key={option} className={styles.radioOption}>
            <input
              className={styles.radioInput}
              type="radio"
              name={name}
              value={option}
              checked={option === value}
              onChange={() => onChange(option)}
            />
            {option}
          </label>
        ))}
      </div>
    </div>
  );
}
