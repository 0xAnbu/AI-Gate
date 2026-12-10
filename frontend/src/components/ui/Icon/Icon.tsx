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
  /* Acciones del baseline nombradas con material symbols (`rules.py:797,815,959,1630,1772,1780`
   * y `traffic.py:533,541,545`). Se dibujan con el trazo del sistema en vez de la fuente Material,
   * que no se distribuye: el significante y la posición son los del baseline. */
  add: <path d="M12 5v14M5 12h14" />,
  save: (
    <>
      <path d="M5 3h11l3 3v15H5z" />
      <path d="M8 3v6h8V3M8 14h8v7H8z" />
    </>
  ),
  edit: (
    <>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
      <path d="m14 6 4 4" />
    </>
  ),
  delete: (
    <>
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
      <path d="M10 11v6M14 11v6" />
    </>
  ),
  science: (
    <>
      <path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3" />
      <path d="M8 15h8" />
    </>
  ),
  history: (
    <>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
      <path d="M3 3v5h5M12 8v5l3 2" />
    </>
  ),
  play: <path d="M7 4.5 19 12 7 19.5z" />,
  pause: <path d="M9 4v16M15 4v16" />,
  replay: (
    <>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
      <path d="M3 3v5h5" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s3.7-7 10-7 10 7 10 7-3.7 7-10 7-10-7-10-7z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  undo: (
    <>
      <path d="M9 7 4 12l5 5" />
      <path d="M4 12h10a5 5 0 0 1 0 10H8" />
    </>
  ),
  sync: (
    <>
      <path d="M20 12a8 8 0 0 1-13.7 5.7M4 12a8 8 0 0 1 13.7-5.7" />
      <path d="M17.7 2.5v4.3h-4.3M6.3 21.5v-4.3h4.3" />
    </>
  ),
  networkCheck: (
    <>
      <circle cx="12" cy="5" r="2.5" />
      <circle cx="5" cy="19" r="2.5" />
      <circle cx="19" cy="19" r="2.5" />
      <path d="M12 7.5v5M5 16.5v-4h14v4" />
      <path d="m14.5 12.5 2 2 3.5-3.5" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5" />
      <path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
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
      data-icon={name}
    >
      {ICONS[name]}
    </svg>
  );
}
