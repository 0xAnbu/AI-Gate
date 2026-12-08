import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Select } from './Select';

const options = [
  { value: 'allow', label: 'Permitir' },
  { value: 'block', label: 'Bloquear' },
];

describe('Select', () => {
  it('emite el valor elegido', async () => {
    const onChange = vi.fn();
    render(<Select label="Decisión" options={options} value="allow" onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText('Decisión'), 'block');
    expect(onChange).toHaveBeenCalledWith('block');
  });

  it('muestra la opción vacía solo cuando se ofrece', () => {
    const { rerender } = render(
      <Select label="Decisión" options={options} value="allow" onChange={vi.fn()} />,
    );
    expect(screen.queryByRole('option', { name: 'Sin filtrar' })).toBeNull();

    rerender(
      <Select
        label="Decisión"
        options={options}
        value=""
        onChange={vi.fn()}
        placeholder="Sin filtrar"
      />,
    );
    expect(screen.getByRole('option', { name: 'Sin filtrar' })).toBeInTheDocument();
  });

  it('no emite cambios si está deshabilitado', async () => {
    const onChange = vi.fn();
    render(
      <Select label="Decisión" options={options} value="allow" onChange={onChange} disabled />,
    );
    expect(screen.getByLabelText('Decisión')).toBeDisabled();
    expect(onChange).not.toHaveBeenCalled();
  });
});
