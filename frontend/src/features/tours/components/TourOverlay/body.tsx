import { Fragment, type ReactNode } from 'react';

/**
 * Renderiza el markup de un paso de tutorial **sin inyectar HTML**.
 *
 * El contenido es estático y está validado al cargar (`content.ts`), pero aun así
 * se convierte a elementos de React con lista blanca y sin atributos: nada de
 * `dangerouslySetInnerHTML`, nada de manejadores, nada de `href`. Una etiqueta
 * desconocida se desenvuelve conservando su texto, así que un cambio de contenido
 * nunca rompe el paso.
 */

/** Etiquetas admitidas: tabla estática, sin atributos ni manejadores. */
const ALLOWED_TAGS: Record<string, true> = {
  P: true,
  STRONG: true,
  EM: true,
  B: true,
  I: true,
  UL: true,
  OL: true,
  LI: true,
  CODE: true,
  BR: true,
  SMALL: true,
  SPAN: true,
};

function toNodes(node: Node, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let childIndex = 0;

  node.childNodes.forEach((child) => {
    const key = `${keyPrefix}-${childIndex}`;
    childIndex += 1;

    if (child.nodeType === Node.TEXT_NODE) {
      const text = child.textContent ?? '';
      if (text.trim() !== '') {
        nodes.push(<Fragment key={key}>{text}</Fragment>);
      }
      return;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) {
      return;
    }

    const element = child as Element;
    const children = toNodes(element, key);
    if (ALLOWED_TAGS[element.tagName] !== true) {
      nodes.push(<Fragment key={key}>{children}</Fragment>);
      return;
    }

    switch (element.tagName) {
      case 'P':
        nodes.push(<p key={key}>{children}</p>);
        break;
      case 'STRONG':
      case 'B':
        nodes.push(<strong key={key}>{children}</strong>);
        break;
      case 'EM':
      case 'I':
        nodes.push(<em key={key}>{children}</em>);
        break;
      case 'UL':
        nodes.push(<ul key={key}>{children}</ul>);
        break;
      case 'OL':
        nodes.push(<ol key={key}>{children}</ol>);
        break;
      case 'LI':
        nodes.push(<li key={key}>{children}</li>);
        break;
      case 'CODE':
        nodes.push(<code key={key}>{children}</code>);
        break;
      case 'SMALL':
        nodes.push(<small key={key}>{children}</small>);
        break;
      case 'SPAN':
        nodes.push(<span key={key}>{children}</span>);
        break;
      case 'BR':
        nodes.push(<br key={key} />);
        break;
      default:
        nodes.push(<Fragment key={key}>{children}</Fragment>);
    }
  });

  return nodes;
}

/** Convierte el markup de un paso en nodos de React seguros. */
export function renderTourBody(html: string): ReactNode {
  if (typeof DOMParser === 'undefined') {
    return html;
  }
  const parsed = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const container = parsed.body.firstElementChild;
  if (!container) {
    return null;
  }
  return toNodes(container, 'tour');
}
