import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Alert } from './Alert';

describe('Alert', () => {
  it('anuncia los errores de forma inmediata', () => {
    render(
      <Alert tone="error" title="No se pudo leer">
        La API no responde.
      </Alert>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo leer');
    expect(screen.getByRole('alert')).toHaveTextContent('La API no responde.');
  });

  it('anuncia el resto de avisos como estado, sin interrumpir', () => {
    render(<Alert tone="warning">Sin acreditar en esta plataforma.</Alert>);
    expect(screen.getByRole('status')).toHaveTextContent('Sin acreditar en esta plataforma.');
  });

  it('expone el tono semántico', () => {
    render(<Alert tone="success">Comprobación correcta.</Alert>);
    expect(screen.getByRole('status')).toHaveAttribute('data-tone', 'success');
  });
});
