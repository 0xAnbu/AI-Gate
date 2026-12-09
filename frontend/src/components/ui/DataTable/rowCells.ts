import type { ReactNode } from 'react';

/**
 * Una fila de `DataTable`: celdas ya renderizadas, en el orden de las columnas.
 *
 * Existe como función —y no como array literal— porque estas celdas **no** son una lista que
 * React renderice: `DataTable` las coloca por posición. Un array literal con elementos JSX haría
 * pensar que faltan claves, y añadirlas sería ruido que no cambia nada; esta firma dice lo que
 * son.
 */
export function rowCells(...cells: readonly ReactNode[]): ReactNode[] {
  return [...cells];
}
