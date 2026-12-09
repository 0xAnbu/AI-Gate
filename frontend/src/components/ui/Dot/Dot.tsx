import { cx } from '../../../presentation/cx';
import type { Tone } from '../../../presentation/tones';
import styles from './Dot.module.css';

/** Punto de estado del menú lateral y de los chips (`.dot` de `aigate.css`). */
export function Dot({ tone = 'idle' }: { readonly tone?: Tone }) {
  return <span className={cx(styles.dot, styles[tone])} aria-hidden="true" />;
}
