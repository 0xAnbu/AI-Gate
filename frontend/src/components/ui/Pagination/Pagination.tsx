import { Icon } from '../Icon/Icon';
import styles from './Pagination.module.css';

export interface PaginationProps {
  readonly page: number;
  readonly pages: number;
  readonly onChange: (page: number) => void;
  /** Nombre accesible del control («Página»). */
  readonly label?: string;
  /** Anclaje semántico del tutorial (`data-tour-id`). */
  readonly tourId?: string;
}

/**
 * Paginador (`st.number_input("Página", 1, pages)` del baseline, PAGE_SIZE = 25).
 *
 * Solo aparece cuando hay más de una página, igual que en el baseline: si todo cabe, no hay
 * control que girar. Es un `spinbutton` real, así que las flechas y el teclado funcionan; el
 * valor se recorta a [1, pages] antes de avisar, nunca se envía fuera de rango.
 */
export function Pagination({ page, pages, onChange, label = 'Página', tourId }: PaginationProps) {
  function go(next: number): void {
    const clamped = Math.min(Math.max(next, 1), pages);
    if (clamped !== page) onChange(clamped);
  }

  return (
    <div className={styles.pager} role="group" aria-label="Paginación" data-tour-id={tourId}>
      <button
        type="button"
        className={styles.step}
        onClick={() => go(page - 1)}
        disabled={page <= 1}
        aria-label="Página anterior"
      >
        <Icon name="chevron" size={13} />
      </button>
      <label className={styles.field}>
        <span>{label}</span>
        <input
          className={styles.input}
          type="number"
          min={1}
          max={pages}
          value={page}
          onChange={(event) => go(Number(event.target.value))}
        />
      </label>
      <span className={styles.of}>{`de ${pages}`}</span>
      <button
        type="button"
        className={styles.step}
        onClick={() => go(page + 1)}
        disabled={page >= pages}
        aria-label="Página siguiente"
      >
        <Icon name="chevron" size={13} />
      </button>
    </div>
  );
}
