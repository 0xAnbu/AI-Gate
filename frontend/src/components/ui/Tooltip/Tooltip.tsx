import { useId, useState, type ReactNode } from 'react';

import { cx } from '../../../presentation/cx';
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
      <span id={id} className={open ? cx(styles.bubble, styles.open) : styles.hidden} role="note">
        {text}
      </span>
    </span>
  );
}

export interface HintProps {
  /** Dueño de la burbuja: el control que se explica. */
  readonly children: ReactNode;
  /**
   * Motivo completo, o nada cuando el control sí puede usarse. El envoltorio se mantiene siempre
   * que exista para que el control no se vuelva a montar al cambiar entre habilitado y
   * deshabilitado (un remontaje pierde el foco y la referencia que tenga el operador).
   */
  readonly text?: string;
  /** `id` de la burbuja, para que el control lo cite con `aria-describedby`. */
  readonly id: string;
  readonly testId?: string;
  /** Alineación de la burbuja respecto al control. */
  readonly align?: 'start' | 'center';
}

/**
 * Burbuja para un control que **no recibe eventos**: el caso que motiva la pieza es el botón
 * deshabilitado, donde el `title` nativo no aparece y tampoco hay foco que anunciarlo.
 *
 * El envoltorio captura el puntero —el control deshabilitado lleva `pointer-events: none` en CSS—
 * y publica el motivo en un `role="note"` que el control cita con `aria-describedby`. Nada se
 * inventa: el texto es el que la vista ya calcula como causa real.
 */
export function Hint({ children, text, id, testId, align = 'center' }: HintProps) {
  const [open, setOpen] = useState(false);
  return (
    <span
      className={styles.hintRoot}
      data-testid={testId}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      {text === undefined ? null : (
        <span
          id={id}
          className={cx(styles.bubble, styles.hint, open ? styles.open : styles.hidden)}
          data-align={align}
          role="note"
        >
          {text}
        </span>
      )}
    </span>
  );
}
