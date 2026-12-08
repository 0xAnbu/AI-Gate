import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Icon } from './Icon';

describe('Icon', () => {
  it('oculta el icono a lectores de pantalla cuando no tiene título', () => {
    const { container } = render(<Icon name="shield" />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('role')).toBeNull();
    expect(svg?.getAttribute('data-icon')).toBe('shield');
  });

  it('expone un nombre accesible cuando recibe título', () => {
    render(<Icon name="alert" title="Aviso" />);
    expect(screen.getByRole('img', { name: 'Aviso' })).toBeInTheDocument();
  });

  it('hereda el color del contenedor (currentColor) y no fija relleno', () => {
    const { container } = render(<Icon name="check" />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('stroke')).toBe('currentColor');
    expect(svg?.getAttribute('fill')).toBe('none');
  });
});
