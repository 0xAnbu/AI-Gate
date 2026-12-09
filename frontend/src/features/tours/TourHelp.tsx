/**
 * Ayuda contextual: el botón «?» del shell, su menú y el centro de ayuda.
 *
 * Es la entrada real al motor de tutoriales. No publica recorridos propios ni inventa los que
 * faltan: pinta **lo que el registro tiene**, que es exactamente lo que se puede ejecutar hoy.
 * Los pasos pendientes viven en `pending.ts` y no aparecen aquí, así que la consola no ofrece un
 * tutorial que luego no podría resaltar.
 *
 * Tres superficies, como en el baseline (`tour_runtime.js` + `§Tutoriales` de `aigate.css`):
 * - el botón, fijo en la esquina inferior derecha, con el mismo círculo de 42 px;
 * - el menú de tres filas (tutorial de la sección, flujos, centro de ayuda);
 * - el centro de ayuda, con los recorridos agrupados por nivel, su progreso y la acción que toca
 *   (empezar, reanudar o repetir). El progreso se puede reiniciar con confirmación en dos pasos.
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';

import { offerContent } from './offer';
import { viewForPath } from './registry';
import { useTour } from './TourProvider';
import type { Tour } from './types';
import styles from './TourHelp.module.css';

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const GROUPS: readonly { level: 1 | 2 | 3; label: string }[] = [
  { level: 1, label: 'Introducción general' },
  { level: 2, label: 'Tutoriales por sección' },
  { level: 3, label: 'Flujos de trabajo' },
];

type Panel = 'closed' | 'menu' | 'center';

const CENTER_TITLES = {
  all: [
    'Centro de ayuda',
    'Tutoriales de la consola: puedes empezar, reanudar o repetir cualquiera.',
  ],
  workflows: ['Flujos de trabajo', 'Tareas completas: algunas recorren más de una vista.'],
} as const;

export function TourHelp() {
  const { tours, progress, start, reset, offer, acceptOffer, dismissOffer } = useTour();
  const location = useLocation();
  const [panel, setPanel] = useState<Panel>('closed');
  const [workflowsOnly, setWorkflowsOnly] = useState(false);
  const [armed, setArmed] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const surface = useRef<HTMLDivElement | null>(null);

  const open = panel !== 'closed';

  // `Esc` cierra y devuelve el foco al botón, que es de donde salió el operador; con la tarjeta de
  // primer acceso delante, la descarta (el recorrido sigue en el centro, sin empezar).
  useEffect(() => {
    if (!open && offer === null) return;
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (open) {
        setPanel('closed');
        trigger.current?.focus({ preventScroll: true });
        return;
      }
      dismissOffer();
    }
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open, offer, dismissOffer]);

  // El foco entra en la superficie abierta: el menú en su primera fila y el centro en su panel.
  useEffect(() => {
    if (!open) return;
    const node = surface.current;
    const first = node?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? node)?.focus({ preventScroll: true });
  }, [open, workflowsOnly]);

  const view = viewForPath(location.pathname);
  const sectionTour = tours.find((tour) => tour.level === 2 && tour.view === view);

  function close(event?: { preventDefault: () => void }): void {
    setPanel('closed');
    setArmed(false);
    event?.preventDefault();
    trigger.current?.focus({ preventScroll: true });
  }

  function run(tour: Tour): void {
    const entry = progress.tours[tour.id];
    const step = entry?.status === 'paused' ? entry.step : 0;
    setPanel('closed');
    setArmed(false);
    start(tour.id, step);
  }

  function containTab(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'Tab' || panel !== 'center') return;
    const node = surface.current;
    if (node === null) return;
    const focusable = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (first === undefined || last === undefined) return;
    if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    }
  }

  function actionLabel(tour: Tour): string {
    const entry = progress.tours[tour.id];
    if (entry?.status === 'paused') return 'Reanudar';
    if (entry?.status === 'finished') return 'Repetir';
    return 'Empezar';
  }

  function statusLabel(tour: Tour): string {
    const entry = progress.tours[tour.id];
    if (entry?.status === 'paused') return `en curso · paso ${entry.step + 1}`;
    if (entry?.status === 'finished') return 'completado';
    // `skipped`: la tarjeta de primer acceso se pintó y el operador la descartó (baseline
    // `statusLabel`: «omitido»). El recorrido sigue disponible desde aquí.
    if (entry?.status === 'skipped') return 'omitido';
    return 'sin empezar';
  }

  function row(tour: Tour) {
    const entry = progress.tours[tour.id];
    return (
      <div className={styles.row} key={tour.id} data-testid="tour-help-row">
        <div className={styles.rowMain}>
          <p className={styles.rowTitle}>
            {tour.title}
            <span className={styles.state} data-state={entry?.status ?? 'not-started'}>
              {statusLabel(tour)}
            </span>
          </p>
          <small>{`${tour.summary} · ${tour.steps.length} pasos`}</small>
        </div>
        <button
          type="button"
          className={styles.rowButton}
          onClick={() => run(tour)}
          data-testid="tour-help-start"
          data-tour-step={tour.id}
        >
          {actionLabel(tour)}
        </button>
      </div>
    );
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={styles.help}
        data-testid="tour-help"
        data-tour-id="tour-help"
        aria-label="Ayuda y tutoriales"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Ayuda y tutoriales"
        onClick={() => {
          if (open) {
            close();
            return;
          }
          // Abrir la ayuda descarta el ofrecimiento sin arrancar nada (baseline: `openDialog`).
          dismissOffer();
          setPanel('menu');
        }}
      >
        ?
      </button>
      {panel === 'closed'
        ? null
        : createPortal(
            <div
              ref={surface}
              className={panel === 'menu' ? styles.menu : styles.backdrop}
              role={panel === 'menu' ? 'menu' : 'dialog'}
              aria-label={panel === 'menu' ? 'Tutoriales disponibles' : undefined}
              aria-modal={panel === 'menu' ? undefined : true}
              aria-labelledby={panel === 'menu' ? undefined : 'tour-help-title'}
              tabIndex={-1}
              data-testid={panel === 'menu' ? 'tour-help-menu' : 'tour-center'}
              onKeyDown={containTab}
              onClick={
                panel === 'menu'
                  ? undefined
                  : (event) => {
                      if (event.target === event.currentTarget) close();
                    }
              }
            >
              {panel === 'menu' ? (
                <>
                  {sectionTour === undefined ? null : (
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.menuRow}
                      onClick={() => run(sectionTour)}
                      data-testid="tour-help-section"
                    >
                      <span>Tutorial de esta sección</span>
                      <small>{sectionTour.title}</small>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.menuRow}
                    onClick={() => {
                      setWorkflowsOnly(true);
                      setPanel('center');
                    }}
                  >
                    <span>Flujos de trabajo</span>
                    <small>Tareas completas, de principio a fin</small>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.menuRow}
                    onClick={() => {
                      setWorkflowsOnly(false);
                      setPanel('center');
                    }}
                    data-testid="tour-help-center"
                  >
                    <span>Centro de ayuda</span>
                    <small>Todos los tutoriales y su progreso</small>
                  </button>
                </>
              ) : (
                <div className={styles.dialog}>
                  <div className={styles.dialogHead}>
                    <div>
                      <h2 id="tour-help-title">
                        {CENTER_TITLES[workflowsOnly ? 'workflows' : 'all'][0]}
                      </h2>
                      <p>{CENTER_TITLES[workflowsOnly ? 'workflows' : 'all'][1]}</p>
                    </div>
                    <button
                      type="button"
                      className={styles.close}
                      aria-label="Cerrar el centro de ayuda"
                      onClick={() => close()}
                    >
                      ×
                    </button>
                  </div>
                  <div className={styles.dialogBody}>
                    {GROUPS.filter((group) => !workflowsOnly || group.level === 3).map((group) => {
                      const inGroup = tours.filter((tour) => tour.level === group.level);
                      if (inGroup.length === 0) return null;
                      return (
                        <div key={group.label}>
                          <p className={styles.groupLabel}>{group.label}</p>
                          {inGroup.map((tour) => row(tour))}
                        </div>
                      );
                    })}
                  </div>
                  <div className={styles.dialogFoot}>
                    <button
                      type="button"
                      className={styles.linkButton}
                      onClick={() => {
                        if (!armed) {
                          setArmed(true);
                          return;
                        }
                        reset();
                        close();
                      }}
                    >
                      {armed
                        ? '¿Seguro? Pulsa otra vez para borrar el progreso'
                        : 'Reiniciar todo el progreso'}
                    </button>
                    <span className={styles.footNote}>
                      El progreso se guarda en este navegador. Solo aparecen los recorridos que la
                      consola puede ejecutar hoy.
                    </span>
                  </div>
                </div>
              )}
            </div>,
            document.body,
          )}
      {offer === null || panel !== 'closed'
        ? null
        : createPortal(
            <div
              className={styles.offer}
              role="dialog"
              aria-label={offerContent(offer).title}
              data-testid="tour-offer"
            >
              <h3 className={styles.offerTitle}>{offerContent(offer).title}</h3>
              <p className={styles.offerBody}>{offerContent(offer).body}</p>
              <div className={styles.offerActions}>
                <button
                  type="button"
                  className={styles.offerPrimary}
                  data-testid="tour-offer-start"
                  onClick={acceptOffer}
                >
                  Empezar tutorial
                </button>
                <button
                  type="button"
                  className={styles.offerGhost}
                  data-testid="tour-offer-dismiss"
                  onClick={dismissOffer}
                >
                  Ahora no
                </button>
              </div>
            </div>,
            document.body,
          )}
    </>
  );
}
