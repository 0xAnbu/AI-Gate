import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Button } from './Button';

describe('Button', () => {
  it('emite un callback al pulsarlo', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Aplicar</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('no emite callback cuando está deshabilitado', async () => {
    const onClick = vi.fn();
    render(
      <Button onClick={onClick} disabled>
        Aplicar
      </Button>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('mientras carga queda bloqueado y anuncia el estado ocupado', async () => {
    const onClick = vi.fn();
    render(
      <Button onClick={onClick} loading>
        Aplicar
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Aplicar' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('usa type=button por defecto y respeta type=submit', () => {
    const { rerender } = render(<Button>Enviar</Button>);
    expect(screen.getByRole('button', { name: 'Enviar' })).toHaveAttribute('type', 'button');
    rerender(<Button type="submit">Enviar</Button>);
    expect(screen.getByRole('button', { name: 'Enviar' })).toHaveAttribute('type', 'submit');
  });

  it('anuncia la variante en un atributo de datos, no en la lógica', () => {
    render(<Button variant="net">Confirmar</Button>);
    expect(screen.getByRole('button', { name: 'Confirmar' })).toHaveAttribute(
      'data-variant',
      'net',
    );
  });
});
