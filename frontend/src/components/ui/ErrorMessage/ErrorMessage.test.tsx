import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ErrorMessage } from './ErrorMessage';

describe('ErrorMessage', () => {
  it('muestra el mensaje, el código estable y los campos afectados', () => {
    render(
      <ErrorMessage
        error={{
          message: 'La petición no cumple el contrato.',
          code: 'validation_failed',
          fields: { port: 'debe ser un entero entre 1024 y 65535' },
        }}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('La petición no cumple el contrato.');
    expect(alert).toHaveTextContent('validation_failed');
    expect(alert).toHaveTextContent('port');
    expect(alert).toHaveTextContent('debe ser un entero entre 1024 y 65535');
  });

  it('solo ofrece reintento cuando hay callback', async () => {
    const onRetry = vi.fn();
    const { rerender } = render(<ErrorMessage error="fallo" />);
    expect(screen.queryByRole('button', { name: /reintentar/i })).toBeNull();

    rerender(<ErrorMessage error="fallo" onRetry={onRetry} />);
    await userEvent.click(screen.getByRole('button', { name: /reintentar/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('acepta un error simple sin inventar código ni campos', () => {
    render(<ErrorMessage error="No se pudo contactar con la API local." />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('No se pudo contactar con la API local.');
    expect(screen.queryByLabelText('Campos afectados')).toBeNull();
    expect(alert.textContent).not.toContain('código:');
  });
});
