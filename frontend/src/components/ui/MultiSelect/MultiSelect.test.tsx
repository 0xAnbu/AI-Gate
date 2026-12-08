import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { MultiSelect } from './MultiSelect';

const options = [
  { value: 'tcp', label: 'TCP' },
  { value: 'udp', label: 'UDP' },
  { value: 'icmp', label: 'ICMP' },
];

describe('MultiSelect', () => {
  it('añade un valor a la selección existente', async () => {
    const onChange = vi.fn();
    render(
      <MultiSelect label="Protocolos" options={options} values={['tcp']} onChange={onChange} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Protocolos' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'UDP' }));
    expect(onChange).toHaveBeenCalledWith(['tcp', 'udp']);
  });

  it('retira un valor desde su etiqueta', async () => {
    const onChange = vi.fn();
    render(
      <MultiSelect
        label="Protocolos"
        options={options}
        values={['tcp', 'udp']}
        onChange={onChange}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Quitar TCP' }));
    expect(onChange).toHaveBeenCalledWith(['udp']);
  });

  it('anuncia el despliegue y muestra el marcador cuando no hay selección', async () => {
    render(<MultiSelect label="Protocolos" options={options} values={[]} onChange={vi.fn()} />);
    const control = screen.getByRole('button', { name: 'Protocolos' });
    expect(control).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Ninguno seleccionado')).toBeInTheDocument();

    await userEvent.click(control);
    expect(control).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
  });

  it('no emite cambios si está deshabilitado', async () => {
    const onChange = vi.fn();
    render(
      <MultiSelect label="Protocolos" options={options} values={[]} onChange={onChange} disabled />,
    );
    const control = screen.getByRole('button', { name: 'Protocolos' });
    expect(control).toBeDisabled();
    await userEvent.click(control);
    expect(onChange).not.toHaveBeenCalled();
  });
});
