import { useId, useLayoutEffect, useRef } from 'react';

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
  /**
   * Paso del control. Por defecto el del `st.slider` flotante del baseline (0.01 s), no 1 s: con
   * paso entero un intervalo de menos de un segundo no se puede recortar y los dos extremos
   * colapsan en el mismo valor.
   */
  readonly step?: number;
}

/**
 * Intervalo de tiempo (`st.slider` con tupla).
 *
 * Dos `input[type=range]` superpuestos sobre la misma pista: cada extremo conserva su semántica
 * nativa (flechas, `Home`/`End`) y se impide que se crucen. El intervalo completo no filtra
 * nada, que es el valor inicial del baseline.
 */
export function RangeSlider({
  label,
  min,
  max,
  value,
  onChange,
  marks,
  step = 0.01,
}: RangeSliderProps) {
  const generated = useId();
  const startId = `range-start-${generated}`;
  const endId = `range-end-${generated}`;
  const labelId = `${startId}-label`;
  const [start, end] = value;
  // Posición del tramo elegido dentro de la pista: es el segmento que se pinta destacado, y los
  // dos exteriores se quedan con el color de la pista. La geometría la declara el CSS Module; aquí
  // solo viajan dos porcentajes como variables de la pista (un componente no escribe estilos
  // inline: la regla del cliente lo prohíbe y los tokens son la única fuente de medidas).
  const fill = useRef<HTMLSpanElement>(null);
  const span = max - min;
  useLayoutEffect(() => {
    const track = fill.current;
    if (track === null) return;
    const percent = (position: number): number =>
      span <= 0 ? 0 : Math.min(Math.max(((position - min) / span) * 100, 0), 100);
    track.style.setProperty('--range-from', `${percent(start)}%`);
    track.style.setProperty('--range-to', `${percent(end)}%`);
  }, [start, end, min, max, span]);

  return (
    <Field labelId={labelId} htmlFor={startId} label={label}>
      <div className={styles.range} role="group" aria-labelledby={labelId}>
        <span className={styles.rail} aria-hidden="true" />
        <span className={styles.railFill} ref={fill} aria-hidden="true" data-testid="range-fill" />
        <input
          id={startId}
          className={styles.thumb}
          type="range"
          min={min}
          max={max}
          step={step}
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
          step={step}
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
