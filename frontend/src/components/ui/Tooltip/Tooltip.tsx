import { useId, useState, type ReactNode } from 'react';

import { cx } from '../../../lib/cx';
import styles from './Tooltip.module.css';

export interface TooltipProps {
  /** Texto explicativo. Debe aportar información, no repetir la etiqueta visible. */
  label: string;
  children: ReactNode;
  className?: string;
}

/**
 * Descripción emergente al pasar el ratón o al enfocar el elemento. Se abre
 * también con teclado (`:focus-within`) y se cierra con Escape, de modo que no
 * esconde información tras un gesto exclusivamente de ratón.
 */
export function Tooltip({ label, children, className }: TooltipProps) {
  const id = `tooltip-${useId()}`;
  const [visible, setVisible] = useState(false);
  return (
    <span
      className={cx(styles.wrapper, className)}
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocusCapture={() => setVisible(true)}
      onBlurCapture={() => setVisible(false)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setVisible(false);
      }}
      aria-describedby={visible ? id : undefined}
    >
      {children}
      {visible ? (
        <span className={styles.tooltip} role="tooltip" id={id}>
          {label}
        </span>
      ) : null}
    </span>
  );
}
