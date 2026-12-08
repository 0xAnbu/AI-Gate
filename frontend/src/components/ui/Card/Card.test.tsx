import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Button } from '../Button/Button';
import { Card } from './Card';

describe('Card', () => {
  it('pinta título, subtítulo y contenido', () => {
    render(
      <Card title="Capacidades" subtitle="Lo que esta máquina puede hacer">
        <p>contenido</p>
      </Card>,
    );
    expect(screen.getByRole('heading', { name: 'Capacidades' })).toBeInTheDocument();
    expect(screen.getByText('Lo que esta máquina puede hacer')).toBeInTheDocument();
    expect(screen.getByText('contenido')).toBeInTheDocument();
  });

  it('no dibuja cabecera si no hay nada que titular', () => {
    const { container } = render(<Card>solo contenido</Card>);
    expect(container.querySelector('header')).toBeNull();
    expect(screen.getByText('solo contenido')).toBeInTheDocument();
  });

  it('emite los callbacks de las acciones de su cabecera', async () => {
    const onRefresh = vi.fn();
    render(
      <Card title="Sistema" tools={<Button onClick={onRefresh}>Refrescar</Button>}>
        <p>datos</p>
      </Card>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Refrescar' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('expone la variante textil como dato, no como lógica', () => {
    render(
      <Card surface="panel-side" title="Panel lateral">
        <p>x</p>
      </Card>,
    );
    expect(screen.getByText('Panel lateral').closest('[data-surface]')).toHaveAttribute(
      'data-surface',
      'panel-side',
    );
  });
});
