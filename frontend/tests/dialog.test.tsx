import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Dialog } from '../src/components/ui/Dialog/Dialog';
import { Tooltip } from '../src/components/ui/Tooltip/Tooltip';

describe('Dialog', () => {
  it('se anuncia como modal con su título y las acciones del pie', () => {
    render(
      <Dialog
        title="Eliminar regla"
        onClose={() => undefined}
        actions={<button type="button">Eliminar del borrador</button>}
      >
        <p>Se quitará blk-demo-blocked del borrador.</p>
      </Dialog>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Eliminar regla' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByText('Se quitará blk-demo-blocked del borrador.')).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Eliminar del borrador' })).toBeVisible();
  });

  it('cierra con Escape y con el botón de cerrar', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Dialog title="Guardar revisión" onClose={onClose}>
        <p>sin efecto de red</p>
      </Dialog>,
    );

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('devuelve el foco al disparador cuando se desmonta', async () => {
    const user = userEvent.setup();

    function Harness({ open }: { readonly open: boolean }) {
      return (
        <>
          <button type="button">Nueva regla</button>
          {open ? (
            <Dialog title="Regla del borrador" onClose={() => undefined}>
              <input aria-label="Identificador estable" />
            </Dialog>
          ) : null}
        </>
      );
    }

    const { rerender } = render(<Harness open={false} />);
    const trigger = screen.getByRole('button', { name: 'Nueva regla' });
    await user.click(trigger);
    rerender(<Harness open />);
    const dialog = screen.getByRole('dialog');
    // El foco entra en el diálogo, no se queda detrás del velo.
    expect(dialog.contains(document.activeElement)).toBe(true);
    rerender(<Harness open={false} />);
    // Al cerrarse, el foco vuelve a quien abrió: no se pierde en el `body`.
    expect(document.activeElement).toBe(trigger);
  });
});

describe('Tooltip', () => {
  it('explica el campo con el foco y mantiene el texto accesible', async () => {
    const user = userEvent.setup();
    render(<Tooltip label="Ayuda: Prioridad" text="Menor gana dentro del nivel." />);

    const trigger = screen.getByRole('button', { name: 'Ayuda: Prioridad' });
    expect(screen.getByRole('note')).toHaveTextContent('Menor gana dentro del nivel.');
    await user.tab();
    expect(trigger).toHaveFocus();
    expect(screen.getByRole('note')).toBeVisible();
  });
});
