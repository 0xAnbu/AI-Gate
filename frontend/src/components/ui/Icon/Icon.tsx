import type { JSX, SVGProps } from 'react';

import { cx } from '../../../lib/cx';
import styles from './Icon.module.css';

/**
 * Iconos lineales del prototipo «abrigo burdeos» (trazo 1,55, sin relleno).
 * Se dibujan como SVG en línea con `currentColor`: el color lo decide la
 * superficie que los contiene, nunca el icono. No hay máscaras CSS ni SVG
 * remotos: todo se pinta con el mismo árbol de React.
 */
const PATHS = {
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
  close: <path d="m6 6 12 12M18 6 6 18" />,
} satisfies Record<string, JSX.Element>;

export type IconName = keyof typeof PATHS;

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name' | 'ref'> {
  name: IconName;
  /** Nombre accesible. Sin él el icono es decorativo y se oculta a lectores. */
  title?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

export function Icon({ name, title, size = 'md', className, ...rest }: IconProps) {
  return (
    <svg
      className={cx(styles.icon, styles[size], className)}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.55}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
      data-icon={name}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      {PATHS[name]}
    </svg>
  );
}
