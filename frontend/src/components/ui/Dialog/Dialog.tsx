import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import styles from './Dialog.module.css';

export interface DialogProps {
  readonly title: string;
  /** Cierra el diálogo: Escape, la ✕ o el fondo. Cancelar es siempre posible. */
  readonly onClose: () => void;
  readonly children: ReactNode;
  /** Acciones del pie (confirmar/cancelar). */
  readonly actions?: ReactNode;
  readonly testId?: string;
  /** Anclaje del tutorial sobre la cabecera del diálogo, cuando un paso lo resalta. */
  readonly tourId?: string;
}

/**
 * Diálogo modal (`st.dialog` del baseline).
 *
 * Se monta en `document.body` con `role="dialog"` y `aria-modal`, bloquea el desplazamiento del
 * fondo, mueve el foco al primer control y lo devuelve al cerrar. Escape cierra —descartar una
 * confirmación nunca debe exigir apuntar con el ratón— y el clic en el velo también: el
 * `mousedown` tiene que empezar y terminar fuera de la tarjeta, para que arrastrar el texto desde
 * dentro y soltar fuera no descarte lo escrito. Cerrar nunca guarda: el botón de la acción es el
 * único que envía.
 */
export function Dialog({ title, onClose, children, actions, testId, tourId }: DialogProps) {
  const titleId = `dialog-title-${useId()}`;
  const surface = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<Element | null>(null);
  // El gesto empieza fuera y termina fuera: es un clic en el velo de verdad.
  const pressedScrim = useRef(false);

  useEffect(() => {
    previousFocus.current = document.activeElement;
    const first = surface.current?.querySelector<HTMLElement>(
      'input, select, textarea, button, [href], [tabindex]:not([tabindex="-1"])',
    );
    first?.focus();
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      const restore = previousFocus.current;
      if (restore instanceof HTMLElement) restore.focus();
    };
  }, [onClose]);

  return createPortal(
    <div
      className={styles.scrim}
      data-testid={testId}
      onMouseDown={(event) => {
        pressedScrim.current = event.target === event.currentTarget;
      }}
      onMouseUp={(event) => {
        if (!pressedScrim.current || event.target !== event.currentTarget) return;
        pressedScrim.current = false;
        onClose();
      }}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={surface}
      >
        {/* El anclaje del tutorial va en la cabecera, no en la superficie entera: un diálogo de
            ancho completo deja la tarjeta sin sitio y la recorta en el borde. */}
        <header className={styles.head} data-tour-id={tourId}>
          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          <button type="button" className={styles.close} aria-label="Cerrar" onClick={onClose}>
            ×
          </button>
        </header>
        <div className={styles.body}>{children}</div>
        {actions === undefined ? null : <footer className={styles.actions}>{actions}</footer>}
      </div>
    </div>,
    document.body,
  );
}
