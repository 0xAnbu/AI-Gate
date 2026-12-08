import { useId, useRef, useState, type ReactNode } from 'react';

import { cx } from '../../../lib/cx';
import styles from './Tabs.module.css';

export interface TabItem {
  id: string;
  label: string;
  content: ReactNode;
}

export interface TabsProps {
  items: TabItem[];
  /** Nombre accesible del conjunto de pestañas. */
  label: string;
  /** Modo controlado; si se omite, el componente gestiona la pestaña activa. */
  value?: string;
  defaultValue?: string;
  onValueChange?: (id: string) => void;
  className?: string;
}

/**
 * Pestañas segmentadas del prototipo. Implementan el patrón ARIA de tablist con
 * foco móvil: flechas, Home y End cambian de pestaña, y cada panel se anuncia.
 */
export function Tabs({ items, label, value, defaultValue, onValueChange, className }: TabsProps) {
  const baseId = `tabs-${useId()}`;
  const [internal, setInternal] = useState(defaultValue ?? items[0]?.id ?? '');
  const activeId = value ?? internal;
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  const select = (id: string) => {
    if (value === undefined) setInternal(id);
    onValueChange?.(id);
    refs.current[id]?.focus();
  };

  const move = (offset: number) => {
    if (items.length === 0) return;
    const currentIndex = items.findIndex((item) => item.id === activeId);
    const nextIndex = (currentIndex + offset + items.length) % items.length;
    const next = items[nextIndex];
    if (next) select(next.id);
  };

  const active = items.find((item) => item.id === activeId) ?? items[0];

  return (
    <div className={cx(styles.tabs, className)}>
      <div className={styles.tablist} role="tablist" aria-label={label}>
        {items.map((item) => {
          const selected = item.id === active?.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`${baseId}-tab-${item.id}`}
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${item.id}`}
              tabIndex={selected ? 0 : -1}
              className={cx(styles.tab, selected && styles.selected)}
              ref={(node) => {
                refs.current[item.id] = node;
              }}
              onClick={() => select(item.id)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowRight') {
                  event.preventDefault();
                  move(1);
                } else if (event.key === 'ArrowLeft') {
                  event.preventDefault();
                  move(-1);
                } else if (event.key === 'Home') {
                  event.preventDefault();
                  const first = items[0];
                  if (first) select(first.id);
                } else if (event.key === 'End') {
                  event.preventDefault();
                  const last = items[items.length - 1];
                  if (last) select(last.id);
                }
              }}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {active ? (
        <div
          className={styles.panel}
          role="tabpanel"
          id={`${baseId}-panel-${active.id}`}
          aria-labelledby={`${baseId}-tab-${active.id}`}
          tabIndex={0}
        >
          {active.content}
        </div>
      ) : null}
    </div>
  );
}
