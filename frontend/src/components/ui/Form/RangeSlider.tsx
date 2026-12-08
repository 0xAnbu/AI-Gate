import { useId } from 'react';

import { Field } from './Field';
import styles from './Form.module.css';

export interface RangeSliderProps {
  readonly label: string;
  /** Extremos del intervalo completo (segundos desde el primer flujo). */
  readonly min: number;
  readonly max: number;
  readonly value: readonly [number, number];
  readonly onChange: (value: readonly [number, number]) => void;
  /** Texto de las marcas: inicio y fin ya formateados. */
  readonly marks?: readonly [string, string];
}

/**
 * Intervalo de tiempo (`st.slider` con tupla).
 *
 * Dos `input[type=range]` superpuestos sobre la misma pista: cada extremo conserva su semántica
 * nativa (flechas, `Home`/`End`) y se impide que se crucen. El intervalo completo no filtra
 * nada, que es el valor inicial del baseline.
 */
export function RangeSlider({ label, min, max, value, onChange, marks }: RangeSliderProps) {
  const generated = useId();
  const startId = `range-start-${generated}`;
  const endId = `range-end-${generated}`;
  const labelId = `${startId}-label`;
  const [start, end] = value;

  return (
    <Field labelId={labelId} htmlFor={startId} label={label}>
      <div className={styles.range} role="group" aria-labelledby={labelId}>
        <span className={styles.rail} aria-hidden="true" />
        <input
          id={startId}
          className={styles.thumb}
          type="range"
          min={min}
          max={max}
          step={1}
          value={start}
          aria-label={`${label}: inicio`}
          onChange={(event) => {
            onChange([Math.min(Number(event.target.value), end), end]);
          }}
        />
        <input
          id={endId}
          className={styles.thumb}
          type="range"
          min={min}
          max={max}
          step={1}
          value={end}
          aria-label={`${label}: fin`}
          onChange={(event) => {
            onChange([start, Math.max(Number(event.target.value), start)]);
          }}
        />
      </div>
      {marks === undefined ? null : (
        <div className={styles.rangeValues}>
          <span>{marks[0]}</span>
          <span>{marks[1]}</span>
        </div>
      )}
    </Field>
  );
}
