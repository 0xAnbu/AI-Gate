import { cx } from '../../../lib/cx';
import styles from './Spinner.module.css';

export interface SpinnerProps {
  /** Texto para lectores de pantalla; describe qué se está esperando. */
  label?: string;
  size?: 'sm' | 'md';
  /** Dentro de otra región viva: el icono no vuelve a anunciarse. */
  decorative?: boolean;
  className?: string;
}

/** Indicador de actividad indeterminada. Nunca simula progreso que no existe. */
export function Spinner({
  label = 'Cargando…',
  size = 'md',
  decorative = false,
  className,
}: SpinnerProps) {
  return (
    <span
      className={cx(styles.spinner, styles[size], className)}
      role={decorative ? undefined : 'status'}
      aria-hidden={decorative || undefined}
    >
      <span className={styles.ring} aria-hidden="true" />
      {decorative ? null : <span className="visually-hidden">{label}</span>}
    </span>
  );
}
