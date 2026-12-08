import { cx } from '../../../presentation/cx';
import styles from './Tabs.module.css';

export interface TabsProps {
  readonly items: readonly string[];
  readonly active: string;
  readonly onSelect: (item: string) => void;
  readonly label: string;
  /** Anclaje semántico del tutorial (`data-tour-id`). */
  readonly tourId?: string;
}

/**
 * Selector de pestañas (`.segments` / `st.tabs` del baseline).
 *
 * La pestaña abierta la decide el dueño del estado —la URL—, nunca el componente: así una
 * recarga conserva la pestaña, que es lo que `st.tabs(key="tab", bind="query-params")` garantiza.
 * Las flechas, `Home` y `End` mueven el foco como en un `tablist` real.
 */
export function Tabs({ items, active, onSelect, label, tourId }: TabsProps) {
  return (
    <div className={styles.tablist} role="tablist" aria-label={label} data-tour-id={tourId}>
      {items.map((item, index) => (
        <button
          key={item}
          type="button"
          role="tab"
          aria-selected={item === active}
          tabIndex={item === active ? 0 : -1}
          className={cx(styles.tab, item === active && styles.active)}
          onClick={() => onSelect(item)}
          onKeyDown={(event) => {
            const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
            const target =
              event.key === 'Home'
                ? items[0]
                : event.key === 'End'
                  ? items[items.length - 1]
                  : step === 0
                    ? undefined
                    : items[(index + step + items.length) % items.length];
            if (target === undefined) return;
            event.preventDefault();
            onSelect(target);
          }}
        >
          {item}
        </button>
      ))}
    </div>
  );
}
