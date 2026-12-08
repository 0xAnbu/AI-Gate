import type { ReactNode } from 'react';

import { cx } from '../../../presentation/cx';
import type { Tone } from '../../../presentation/tones';
import styles from './Badge.module.css';

/**
 * Tono de un `theme.badge` del baseline: los cuatro estados de seguridad más `info` y `neutral`.
 * `allow`/`block` se reservan para la decisión de política (ALLOW/BLOCK) y no se mezclan con el
 * tono de estado (`ok`/`fail`), igual que en `aigate.css`.
 */
export type BadgeTone = Tone | 'info' | 'neutral' | 'allow' | 'block' | 'alert' | 'review';

/** Tonos de tipo de regla (`badge.kind-*` de `aigate.css`). */
export type BadgeKind = 'whitelist' | 'blacklist' | 'deterministic' | 'ml';

export interface BadgeProps {
  readonly children: ReactNode;
  readonly tone?: BadgeTone;
  readonly kind?: BadgeKind;
  /** `true` dibuja el punto de color a la izquierda; el baseline lo hace por CSS, aquí se decide. */
  readonly dot?: boolean;
  readonly title?: string;
}

/**
 * Insignia de estado (`.badge` de `aigate.css`).
 *
 * Nunca informa solo por color: el texto dice qué significa, y el título opcional añade el
 * detalle. Sustituye a `theme.badge` sin el `solid`/`has-icon` que el baseline necesitaba porque
 * su marcado era HTML generado.
 */
export function Badge({ children, tone = 'neutral', kind, dot = true, title }: BadgeProps) {
  return (
    <span
      className={cx(styles.badge, styles[tone], kind === undefined ? undefined : styles[kind])}
      title={title}
    >
      {dot ? <span className={styles.mark} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}
