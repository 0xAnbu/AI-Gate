import styles from './PageFooter.module.css';

export interface PageFooterProps {
  readonly left: string;
  readonly right: string;
}

/** Pie de la vista (`theme.footer`): identidad del producto y origen de lo mostrado. */
export function PageFooter({ left, right }: PageFooterProps) {
  return (
    <footer className={styles.footer}>
      <span>{left}</span>
      <span>{right}</span>
    </footer>
  );
}
