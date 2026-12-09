import styles from './SectionTitle.module.css';

/**
 * Rótulo de sección (`.section-title` de `aigate.css`): versalitas con interletraje amplio.
 *
 * `data-role` da al rótulo un nombre estable para las pruebas y el arnés de navegador: el orden de
 * las secciones de un panel es parte de lo que se conserva del baseline.
 */
export function SectionTitle({
  children,
  tourId,
}: {
  readonly children: string;
  /** Anclaje del tutorial, cuando el rótulo es lo que el paso resalta. */
  readonly tourId?: string;
}) {
  return (
    <p className={styles.title} data-role="section-title" data-tour-id={tourId}>
      {children}
    </p>
  );
}
