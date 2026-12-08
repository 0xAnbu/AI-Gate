import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Tabs } from './Tabs';

const items = [
  { id: 'declared', label: 'Declaradas', content: <p>declaradas</p> },
  { id: 'evidence', label: 'Evidencias', content: <p>evidencias</p> },
  { id: 'notes', label: 'Notas', content: <p>notas</p> },
];

describe('Tabs', () => {
  it('muestra la primera pestaña y su panel', () => {
    render(<Tabs items={items} label="Detalle de capacidades" />);
    expect(screen.getByRole('tab', { name: 'Declaradas' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tabpanel')).toHaveTextContent('declaradas');
  });

  it('cambia de panel al pulsar otra pestaña y avisa del cambio', async () => {
    const onValueChange = vi.fn();
    render(<Tabs items={items} label="Detalle de capacidades" onValueChange={onValueChange} />);
    await userEvent.click(screen.getByRole('tab', { name: 'Evidencias' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('evidencias');
    expect(onValueChange).toHaveBeenCalledWith('evidence');
  });

  it('permite recorrer las pestañas con el teclado', async () => {
    render(<Tabs items={items} label="Detalle de capacidades" />);
    await userEvent.tab();
    expect(screen.getByRole('tab', { name: 'Declaradas' })).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Evidencias' })).toHaveFocus();
    expect(screen.getByRole('tabpanel')).toHaveTextContent('evidencias');
    await userEvent.keyboard('{End}');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('notas');
    await userEvent.keyboard('{Home}');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('declaradas');
  });

  it('respeta el valor controlado sin mantener estado propio', async () => {
    const onValueChange = vi.fn();
    render(<Tabs items={items} label="Detalle" value="evidence" onValueChange={onValueChange} />);
    expect(screen.getByRole('tabpanel')).toHaveTextContent('evidencias');
    await userEvent.click(screen.getByRole('tab', { name: 'Notas' }));
    expect(onValueChange).toHaveBeenCalledWith('notes');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('evidencias');
  });
});
