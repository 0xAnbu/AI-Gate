import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Input } from './Input';

describe('Input', () => {
  it('emite el valor introducido', async () => {
    const onChange = vi.fn();
    render(<Input label="Puerto" onChange={onChange} />);
    await userEvent.type(screen.getByLabelText('Puerto'), '85');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('asocia el error al campo y lo marca inválido', () => {
    render(<Input label="Puerto" error="debe ser un entero" hint="1024–65535" />);
    const input = screen.getByLabelText('Puerto');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    const describedBy = input.getAttribute('aria-describedby') ?? '';
    expect(describedBy.split(' ')).toHaveLength(2);
    expect(screen.getByText('debe ser un entero')).toBeInTheDocument();
  });

  it('no emite cambios si está deshabilitado', async () => {
    const onChange = vi.fn();
    render(<Input label="Puerto" onChange={onChange} disabled />);
    const input = screen.getByLabelText('Puerto');
    await userEvent.type(input, '9');
    expect(input).toBeDisabled();
    expect(onChange).not.toHaveBeenCalled();
  });
});
