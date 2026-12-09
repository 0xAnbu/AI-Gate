import type { ReactNode } from 'react';

import { Icon } from '../../ui/Icon/Icon';
import styles from './Topbar.module.css';

export interface TopbarProps {
  /** Nombre de la vista tal como aparece en el menú lateral. */
  readonly view: string;
  /** Chips de estado de la vista (`theme.topbar`). */
  readonly children?: ReactNode;
  /** Anclaje semántico del tutorial (`data-tour-id`) para el bloque de chips de la vista. */
  readonly tourId?: string;
}

/** Cabecera de vista: miga «Consola › <vista>» y chips de estado a la derecha. */
export function Topbar({ view, children, tourId }: TopbarProps) {
  return (
    <header className={styles.topbar}>
      <p className={styles.crumb}>
        Consola
        <Icon name="chevron" size={13} />
        <strong>{view}</strong>
      </p>
      {children === undefined ? null : (
        <div className={styles.actions} data-tour-id={tourId}>
          {children}
        </div>
      )}
    </header>
  );
}
