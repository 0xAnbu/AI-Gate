import { useId, useState } from 'react';

import styles from './Tooltip.module.css';

export interface TooltipProps {
  /** Nombre accesible del disparador (p. ej. «Ayuda: Prioridad»). */
  readonly label: string;
  /** Texto que explica el campo; es el mismo que el `help=` del baseline. */
  readonly text: string;
}

/**
 * Ayuda contextual (`help=` de los widgets del baseline).
 *
 * Un botón `?` con `aria-describedby` hacia el texto: se abre con hover **y** con foco, así que
 * también existe para quien navega con teclado, y se cierra con Escape. El texto no se pierde
 * cuando está cerrado: sigue en el documento para lectores de pantalla (visually hidden).
 */
export function Tooltip({ label, text }: TooltipProps) {
  const id = `tooltip-${useId()}`;
  const [open, setOpen] = useState(false);

  return (
    <span className={styles.root}>
      <button
        type="button"
        className={styles.trigger}
        aria-label={label}
        aria-describedby={id}
        aria-expanded={open}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
        }}
      >
        ?
      </button>
      <span id={id} className={open ? styles.bubble : styles.hidden} role="note">
        {text}
      </span>
    </span>
  );
}
