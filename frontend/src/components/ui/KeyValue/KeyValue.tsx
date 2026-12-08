import type { ReactNode } from 'react';

import styles from './KeyValue.module.css';

/** Una fila de la lista de datos: término y valor ya renderizado. */
export interface KeyValueRow {
  readonly label: string;
  readonly value: ReactNode;
}

export interface KeyValueProps {
  readonly rows: readonly KeyValueRow[];
  readonly caption?: string;
  readonly testId?: string;
}

/**
 * Lista de datos `dl.kv` del baseline.
 *
 * `dl`/`dt`/`dd` y no una tabla: es una relación término → valor, no datos tabulares, y así lo
 * anuncia un lector de pantalla. Los valores llegan ya formateados (texto, `code`, `Badge`).
 */
export function KeyValue({ rows, caption, testId }: KeyValueProps) {
  return (
    <dl className={styles.kv} data-testid={testId}>
      {caption === undefined ? null : <p className={styles.caption}>{caption}</p>}
      {rows.map((row) => (
        <div key={row.label} className={styles.row}>
          <dt className={styles.term}>{row.label}</dt>
          <dd className={styles.value}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
