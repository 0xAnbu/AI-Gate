import type { ReactNode } from 'react';

import { cx } from '../../../lib/cx';
import styles from './Table.module.css';

export interface TableColumn<Row> {
  /** Identificador estable de la columna. */
  key: string;
  header: ReactNode;
  render: (row: Row) => ReactNode;
  align?: 'left' | 'right';
}

export interface TableProps<Row> {
  columns: TableColumn<Row>[];
  rows: Row[];
  /** Identidad de fila, obligatoria: no se usan índices como clave. */
  rowKey: (row: Row) => string;
  caption?: string;
  /** Texto para el estado vacío real. */
  empty?: string;
  /** Si se indica, cada fila es seleccionable con ratón y teclado. */
  onRowSelect?: (row: Row) => void;
  selectedKey?: string;
  className?: string;
}

/**
 * Tabla de datos del prototipo (filas textiles, cabecera pegajosa). No ordena,
 * no pagina y no filtra por su cuenta: recibe filas ya resueltas y avisa de la
 * selección. Los datos se pintan como texto de React, nunca como HTML.
 */
export function Table<Row>({
  columns,
  rows,
  rowKey,
  caption,
  empty = 'Sin datos que mostrar.',
  onRowSelect,
  selectedKey,
  className,
}: TableProps<Row>) {
  return (
    <div className={cx(styles.wrapper, className)}>
      <table className={styles.table}>
        {caption ? <caption className={styles.caption}>{caption}</caption> : null}
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={cx(styles.th, column.align === 'right' && styles.right)}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td className={styles.empty} colSpan={columns.length}>
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row) => {
              const key = rowKey(row);
              const selectable = onRowSelect !== undefined;
              return (
                <tr
                  key={key}
                  className={cx(styles.row, key === selectedKey && styles.selected)}
                  data-selected={key === selectedKey || undefined}
                  tabIndex={selectable ? 0 : undefined}
                  onClick={selectable ? () => onRowSelect?.(row) : undefined}
                  onKeyDown={
                    selectable
                      ? (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            onRowSelect?.(row);
                          }
                        }
                      : undefined
                  }
                >
                  {columns.map((column) => (
                    <td
                      key={column.key}
                      className={cx(styles.td, column.align === 'right' && styles.right)}
                    >
                      {column.render(row)}
                    </td>
                  ))}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
