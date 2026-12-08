import { cx } from '../../../lib/cx';
import styles from './ProgressBar.module.css';

export interface ProgressBarProps {
  /** Valor actual. Se ignora si `indeterminate` está activo. */
  value?: number;
  max?: number;
  /** Etiqueta accesible: qué progreso se representa. */
  label: string;
  /** Muestra el porcentaje junto a la etiqueta. */
  showValue?: boolean;
  indeterminate?: boolean;
  className?: string;
}

/**
 * Barra de progreso con valor accesible. Representa progreso real declarado por
 * quien la usa; no anima nada que el backend no haya informado.
 */
export function ProgressBar({
  value = 0,
  max = 100,
  label,
  showValue = false,
  indeterminate = false,
  className,
}: ProgressBarProps) {
  const safeMax = max > 0 ? max : 100;
  const clamped = Math.min(Math.max(value, 0), safeMax);
  const percent = Math.round((clamped / safeMax) * 100);
  return (
    <div className={cx(styles.wrapper, className)}>
      <div className={styles.head}>
        <span className={styles.label}>{label}</span>
        {showValue && !indeterminate ? <span className={styles.value}>{percent}%</span> : null}
      </div>
      <div
        className={styles.track}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={safeMax}
        {...(indeterminate ? {} : { 'aria-valuenow': clamped })}
      >
        <span
          className={cx(styles.fill, indeterminate && styles.indeterminate)}
          // Valor dinámico: única excepción justificada a «sin estilos en línea».
          style={{ width: indeterminate ? '35%' : `${percent}%` }}
        />
      </div>
    </div>
  );
}
