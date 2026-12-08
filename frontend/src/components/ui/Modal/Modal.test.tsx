import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Button } from '../Button/Button';
import { Modal } from './Modal';

function renderModal(onClose = vi.fn()) {
  render(
    <Modal
      open
      title="Confirmar aplicación de la política"
      onClose={onClose}
      footer={<Button variant="net">Confirmar</Button>}
    >
      <p>Esta acción instala el filtro. Se vuelve a comprobar en el backend.</p>
    </Modal>,
  );
  return onClose;
}

describe('Modal', () => {
  it('no existe en el documento cuando está cerrado', () => {
    render(
      <Modal open={false} title="Cerrado" onClose={vi.fn()}>
        <p>contenido</p>
      </Modal>,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('contenido')).toBeNull();
  });

  it('se anuncia como diálogo modal con nombre accesible', () => {
    renderModal();
    const dialog = screen.getByRole('dialog', {
      name: 'Confirmar aplicación de la política',
    });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText(/Se vuelve a comprobar en el backend/)).toBeInTheDocument();
  });

  it('se cierra con la tecla Escape', async () => {
    const onClose = renderModal();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('se cierra al pulsar fuera de la superficie', async () => {
    const onClose = renderModal();
    await userEvent.click(screen.getByTestId('modal-scrim'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('no se cierra al pulsar dentro del diálogo', async () => {
    const onClose = renderModal();
    await userEvent.click(screen.getByText(/Esta acción instala el filtro/));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('se cierra con el aspa', async () => {
    const onClose = renderModal();
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
