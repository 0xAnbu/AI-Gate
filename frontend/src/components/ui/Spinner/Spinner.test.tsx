import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Spinner } from './Spinner';

describe('Spinner', () => {
  it('se anuncia como estado con un texto por defecto', () => {
    render(<Spinner />);
    expect(screen.getByRole('status')).toHaveTextContent('Cargando…');
  });

  it('permite describir qué se espera', () => {
    render(<Spinner label="Consultando capacidades" />);
    expect(screen.getByRole('status')).toHaveTextContent('Consultando capacidades');
  });
});
