import type { ReactNode } from 'react';

import type { Tone } from '../../../presentation/tones';
import { Dot } from '../Dot/Dot';
import styles from './Chip.module.css';

export interface ChipProps {
  readonly children: ReactNode;
  /** Punto de estado delante del texto; `null` deja el chip sin punto. */
  readonly dot?: Tone | null;
}

/** Chip de la cabecera (`theme.chip`): color + texto, y punto solo cuando hay estado. */
export function Chip({ children, dot = null }: ChipProps) {
  return (
    <span className={styles.chip}>
      {dot === null ? null : <Dot tone={dot} />}
      {children}
    </span>
  );
}
