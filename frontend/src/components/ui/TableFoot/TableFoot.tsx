import styles from './TableFoot.module.css';

export interface TableFootProps {
  /** Texto de la izquierda («N de M eventos (filtrados / total)»). */
  readonly left: string;
  /** Texto de la derecha («Página 1 de 3»). */
  readonly right: string;
}

/**
 * Pie de tabla (`.tablefoot`): recuento a la izquierda y página a la derecha.
 *
 * `data-role` da un nombre estable a la pareja de cifras para las pruebas y el arnés de navegador:
 * el recuento filtrado/total y la página son parte de lo que se conserva del baseline.
 */
export function TableFoot({ left, right }: TableFootProps) {
  return (
    <div className={styles.foot} data-role="table-foot">
      <span>{left}</span>
      <span>{right}</span>
    </div>
  );
}
