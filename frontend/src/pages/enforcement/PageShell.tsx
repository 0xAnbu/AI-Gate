import type { ReactNode } from 'react';

import styles from './PageShell.module.css';

export interface PageShellProps {
  eyebrow: string;
  title: string;
  description: string;
  children: ReactNode;
}

/**
 * Marco común de las vistas de enforcement, ejecución, verificación e
 * historial: una cabecera textil y el contenido ya compuesto.
 *
 * No aporta lógica: solo coloca lo que cada página le pasa.
 */
export function PageShell({ eyebrow, title, description, children }: PageShellProps) {
  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <p className="eyebrow">{eyebrow}</p>
        <h1 className={styles.heroTitle}>{title}</h1>
        <p className={styles.heroSub}>{description}</p>
      </header>
      <div className={styles.content}>{children}</div>
    </div>
  );
}
