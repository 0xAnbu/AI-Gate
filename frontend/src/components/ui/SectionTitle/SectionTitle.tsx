import styles from './SectionTitle.module.css';

/** Rótulo de sección (`.section-title` de `aigate.css`): versalitas con interletraje amplio. */
export function SectionTitle({ children }: { readonly children: string }) {
  return <p className={styles.title}>{children}</p>;
}
