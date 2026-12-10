import { cx } from '../../../presentation/cx';
import styles from './Tabs.module.css';

/** Una pestaña: el `id` es el estado de navegación, la `label` es lo que se lee. */
export interface TabItem {
  readonly id: string;
  readonly label: string;
}

export interface TabsProps {
  readonly items: readonly TabItem[];
  readonly active: string;
  readonly onSelect: (id: string) => void;
  readonly label: string;
  /** Anclaje semántico del tutorial (`data-tour-id`). */
  readonly tourId?: string;
}

/**
 * Selector de pestañas (`.segments` / `st.tabs` del baseline).
 *
 * La pestaña abierta la decide el dueño del estado —la URL—, nunca el componente: así una
 * recarga conserva la pestaña, que es lo que `st.tabs(key="tab", bind="query-params")` garantiza.
 * Las flechas, `Home` y `End` mueven el foco como en un `tablist` real. El estado es el `id`
 * (ASCII, el de la URL) y el texto es la `label`, para que la navegación no lleve tildes.
 */
export function Tabs({ items, active, onSelect, label, tourId }: TabsProps) {
  return (
    <div className={styles.tablist} role="tablist" aria-label={label} data-tour-id={tourId}>
      {items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={item.id === active}
          tabIndex={item.id === active ? 0 : -1}
          className={cx(styles.tab, item.id === active && styles.active)}
          onClick={() => onSelect(item.id)}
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
            onSelect(target.id);
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
