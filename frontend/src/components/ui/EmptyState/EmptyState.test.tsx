import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { EmptyState } from './EmptyState';

describe('EmptyState', () => {
  it('explica qué falta y por qué', () => {
    render(
      <EmptyState
        title="Sin capacidades declaradas"
        description="El backend no publicó ninguna responsabilidad."
      />,
    );
    expect(screen.getByText('Sin capacidades declaradas')).toBeInTheDocument();
    expect(screen.getByText('El backend no publicó ninguna responsabilidad.')).toBeInTheDocument();
  });

  it('omite la descripción cuando no aporta nada', () => {
    const { container } = render(<EmptyState title="Sin datos" />);
    expect(container.querySelectorAll('p')).toHaveLength(1);
  });
});
