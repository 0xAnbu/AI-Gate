import type { ReactNode } from 'react';

import styles from './PageHero.module.css';

export interface PageHeroProps {
  readonly eyebrow: string;
  readonly title: string;
  readonly subtitle: string;
  /** Acciones de la cabecera (botón «Recargar fuente», «Nueva regla», …). */
  readonly actions?: ReactNode;
}

/**
 * Cabecera de la vista (`theme.hero_text`): rótulo en versalitas con filete, título recortado
 * sobre la textura del abrigo, subtítulo y acciones a la derecha.
 */
export function PageHero({ eyebrow, title, subtitle, actions }: PageHeroProps) {
  return (
    <section className={styles.hero} data-tour-id="page-hero">
      <div className={styles.text}>
        <p className={`text-eyebrow ${styles.eyebrow}`}>{eyebrow}</p>
        <h1 className={`textcloth ${styles.title}`}>{title}</h1>
        <p className={styles.subtitle}>{subtitle}</p>
      </div>
      {actions === undefined ? null : <div className={styles.actions}>{actions}</div>}
    </section>
  );
}
