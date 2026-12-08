/**
 * Registro de objetivos de tutorial.
 *
 * Un objetivo se identifica con `data-tour-id` en el componente. Nada de clases
 * CSS generadas ni selectores de la librería: así el tutorial sobrevive a un
 * rediseño y el componente declara explícitamente que es un objetivo.
 */

export const TOUR_TARGET_ATTRIBUTE = 'data-tour-id';

export function selectorFor(targetId: string): string {
  return `[${TOUR_TARGET_ATTRIBUTE}="${CSS.escape(targetId)}"]`;
}

/** Elemento del objetivo, o `null` si la vista actual no lo muestra. */
export function resolveTarget(targetId: string | null | undefined): HTMLElement | null {
  if (!targetId) {
    return null;
  }
  const element = document.querySelector<HTMLElement>(selectorFor(targetId));
  return element ?? null;
}

/** Rectángulo visible del objetivo, recortado al viewport. */
export function targetRect(targetId: string | null | undefined): DOMRect | null {
  const element = resolveTarget(targetId);
  if (!element) {
    return null;
  }
  // jsdom no implementa scrollIntoView; en navegador acerca el objetivo sin saltos.
  element.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  return element.getBoundingClientRect();
}

/** Caja del anillo de resaltado, en píxeles listos para CSS. */
export interface HighlightBox {
  top: string;
  left: string;
  width: string;
  height: string;
}

/** Anillo de resaltado alrededor del objetivo, sin tocar su estilo. */
export function highlightStyle(rect: DOMRect): HighlightBox {
  const pad = 6;
  return {
    top: `${Math.max(0, rect.top - pad)}px`,
    left: `${Math.max(0, rect.left - pad)}px`,
    width: `${rect.width + pad * 2}px`,
    height: `${rect.height + pad * 2}px`,
  };
}
