import type { ReactNode } from 'react';

import { cx } from '../../../presentation/cx';
import styles from './DataTable.module.css';

export interface DataTableProps {
  /** Cabeceras, en el orden del baseline; el conjunto exacto es parte del contrato visual. */
  readonly columns: readonly string[];
  /** Filas ya renderizadas (texto, `Badge`, `code`, …). */
  readonly rows: readonly (readonly ReactNode[])[];
  /** Nombre accesible de la tabla (el baseline lo publica como `aria-label`). */
  readonly label: string;
  /** Índice de la fila elegida: se resalta sin cambiar el orden. */
  readonly selectedIndex?: number | null;
  /** Permite saltos de línea en celdas (`table.wrap` del baseline). */
  readonly wrap?: boolean;
  /** `panel`: 560 px desplazables como el panel del baseline; `none`: crece con el contenido. */
  readonly maxHeight?: 'panel' | 'none';
  readonly testId?: string;
  /** Anclaje semántico del tutorial (`data-tour-id`). */
  readonly tourId?: string;
}

/**
 * Tabla de datos (`.tablewrap` de `aigate.css`).
 *
 * Conserva las tres cosas que el baseline garantiza: cabecera fija al desplazar, filas
 * alternas con textura, fila seleccionada con filete, y celdas que no se recortan. No ordena ni
 * pagina: el orden y la página los decide la vista, porque son parte del estado de la consola.
 */
export function DataTable({
  columns,
  rows,
  label,
  selectedIndex = null,
  wrap = false,
  maxHeight,
  testId,
  tourId,
}: DataTableProps) {
  return (
    <div
      className={styles.wrap}
      data-testid={testId}
      data-tour-id={tourId}
      data-max-height={maxHeight ?? 'panel'}
    >
      <table className={cx(styles.table, wrap && styles.wrapping)} aria-label={label}>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className={cx(index === selectedIndex && styles.selected)}>
              {row.map((cell, cellIndex) => (
                <td key={cellIndex}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
