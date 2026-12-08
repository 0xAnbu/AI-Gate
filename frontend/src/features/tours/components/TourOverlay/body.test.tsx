import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderTourBody } from './body';

function html(source: string): HTMLElement {
  const { container } = render(<div>{renderTourBody(source)}</div>);
  return container;
}

describe('cuerpo de un paso de tutorial', () => {
  it('conserva párrafos, énfasis y listas', () => {
    const container = html('<p>Hola <strong>mundo</strong></p><ul><li>uno</li></ul>');

    expect(container.querySelector('p')).not.toBeNull();
    expect(container.querySelector('strong')?.textContent).toBe('mundo');
    expect(container.querySelectorAll('li')).toHaveLength(1);
  });

  it('elimina etiquetas no admitidas y conserva su texto', () => {
    const container = html('<p>antes <script>alert(1)</script> después</p>');

    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('antes');
    expect(container.textContent).toContain('después');
  });

  it('descarta atributos, incluidos manejadores y enlaces', () => {
    const container = html('<p onclick="alert(1)" title="x">texto</p><a href="http://x">y</a>');

    expect(container.querySelector('[onclick]')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container.querySelector('p')?.getAttribute('title')).toBeNull();
    expect(container.textContent).toContain('texto');
    expect(container.textContent).toContain('y');
  });

  it('desenvuelve etiquetas desconocidas sin perder el contenido', () => {
    const container = html('<section><em>destacado</em></section>');

    expect(container.querySelector('section')).toBeNull();
    expect(container.querySelector('em')?.textContent).toBe('destacado');
  });

  it('no interpreta HTML que venga como texto escapado', () => {
    const container = html('<p>&lt;script&gt;</p>');

    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>');
  });
});
