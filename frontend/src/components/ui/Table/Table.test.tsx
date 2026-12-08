import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Badge } from '../Badge/Badge';
import { Table } from './Table';

interface Row {
  name: string;
  state: string;
}

const rows: Row[] = [
  { name: 'execution', state: 'available' },
  { name: 'capture', state: 'unavailable' },
];

const columns = [
  { key: 'name', header: 'Responsabilidad', render: (row: Row) => row.name },
  {
    key: 'state',
    header: 'Estado',
    render: (row: Row) => (
      <Badge tone={row.state === 'available' ? 'allow' : 'block'}>{row.state}</Badge>
    ),
  },
];

describe('Table', () => {
  it('pinta cabeceras y filas con el contenido de cada columna', () => {
    render(<Table columns={columns} rows={rows} rowKey={(row) => row.name} />);
    expect(screen.getByRole('columnheader', { name: 'Responsabilidad' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'execution' })).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });

  it('avisa de la fila seleccionada con el ratón', async () => {
    const onRowSelect = vi.fn();
    render(
      <Table columns={columns} rows={rows} rowKey={(row) => row.name} onRowSelect={onRowSelect} />,
    );
    await userEvent.click(screen.getByRole('cell', { name: 'capture' }));
    expect(onRowSelect).toHaveBeenCalledWith(rows[1]);
  });

  it('avisa de la fila seleccionada con el teclado', async () => {
    const onRowSelect = vi.fn();
    render(
      <Table columns={columns} rows={rows} rowKey={(row) => row.name} onRowSelect={onRowSelect} />,
    );
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    expect(onRowSelect).toHaveBeenCalledTimes(1);
  });

  it('no permite seleccionar filas si no hay callback', async () => {
    render(<Table columns={columns} rows={rows} rowKey={(row) => row.name} />);
    const row = screen.getByRole('cell', { name: 'execution' }).closest('tr');
    expect(row).not.toHaveAttribute('tabindex');
  });

  it('usa el texto de estado vacío cuando no hay filas', () => {
    render(
      <Table
        columns={columns}
        rows={[]}
        rowKey={(row) => row.name}
        empty="El backend no declaró ninguna responsabilidad."
      />,
    );
    expect(screen.getByText('El backend no declaró ninguna responsabilidad.')).toBeInTheDocument();
  });
});
