import type { ReactElement } from 'react';

import styles from './Icon.module.css';

/**
 * Iconos lineales del prototipo (`theme.ICONS` de `src/aigate/dashboard/theme.py:30-45`).
 *
 * El baseline los dibuja como máscaras CSS porque `st.html` descarta `<svg>`; React no tiene esa
 * limitación, así que se dibujan como SVG en línea con el mismo trazado, el mismo
 * `stroke-width` (1,55) y `currentColor`. Ningún icono es decorativo sin alternativa: el
 * componente siempre va con `aria-hidden` y el texto que lo acompaña es el que informa.
 */
const ICONS = {
  shield: (
    <>
      <path d="M12 2.5 21 6v6c0 5-4 8-9 10-5-2-9-5-9-10V6z" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  rules: (
    <>
      <path d="M4 6h16M4 12h16M4 18h16" />
      <circle cx="9" cy="6" r="2" />
      <circle cx="15" cy="12" r="2" />
      <circle cx="7" cy="18" r="2" />
    </>
  ),
  monitoring: (
    <>
      <path d="M3 3v18h18" />
      <path d="m7 15 4-5 3 3 4-6" />
    </>
  ),
  activity: <path d="M2 12h5l3-7 4 14 3-7h5" />,
  alert: <path d="M12 3 2 20h20zM12 9v5m0 3h.01" />,
  log: <path d="M6 3h9l4 4v14H5V3zm8 0v5h5M8 12h8m-8 4h8" />,
  network: (
    <>
      <circle cx="12" cy="5" r="2.5" />
      <circle cx="5" cy="19" r="2.5" />
      <circle cx="19" cy="19" r="2.5" />
      <path d="M12 7.5v5M5 16.5v-4h14v4" />
    </>
  ),
  ban: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m6 6 12 12" />
    </>
  ),
  check: <path d="m5 12 4 4 10-10" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  refresh: <path d="M20 11a8 8 0 1 0-2 6m2-12v6h-6" />,
  search: (
    <>
      <circle cx="10" cy="10" r="6" />
      <path d="m15 15 5 5" />
    </>
  ),
} satisfies Record<string, ReactElement>;

export type IconName = keyof typeof ICONS;

export interface IconProps {
  readonly name: IconName;
  readonly size?: number;
}

export function Icon({ name, size = 19 }: IconProps) {
  return (
    <svg
      className={styles.icon}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.55}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  );
}
