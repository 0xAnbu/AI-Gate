import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { Tooltip } from './Tooltip';

describe('Tooltip', () => {
  it('no muestra la descripción hasta que hace falta', () => {
    render(
      <Tooltip label="Se vuelve a comprobar en el backend">
        <button type="button">Aplicar</button>
      </Tooltip>,
    );
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('aparece al pasar el ratón y desaparece al salir', async () => {
    render(
      <Tooltip label="Se vuelve a comprobar en el backend">
        <button type="button">Aplicar</button>
      </Tooltip>,
    );
    await userEvent.hover(screen.getByRole('button', { name: 'Aplicar' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Se vuelve a comprobar en el backend');
    await userEvent.unhover(screen.getByRole('button', { name: 'Aplicar' }));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('aparece con el foco de teclado y se cierra con Escape', async () => {
    render(
      <Tooltip label="Requiere confirmación explícita">
        <button type="button">Confirmar</button>
      </Tooltip>,
    );
    await userEvent.tab();
    expect(screen.getByRole('tooltip')).toHaveTextContent('Requiere confirmación explícita');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});
