import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Badge } from '../src/components/ui/Badge/Badge';
import { Callout } from '../src/components/ui/Callout/Callout';
import { DataTable } from '../src/components/ui/DataTable/DataTable';
import { Expander } from '../src/components/ui/Expander/Expander';
import { KeyValue } from '../src/components/ui/KeyValue/KeyValue';
import { Pagination } from '../src/components/ui/Pagination/Pagination';
import { Panel } from '../src/components/ui/Panel/Panel';
import { SectionTitle } from '../src/components/ui/SectionTitle/SectionTitle';
import { TableFoot } from '../src/components/ui/TableFoot/TableFoot';

describe('Panel', () => {
  it('publica el título como encabezado de nivel 2 y el subtítulo como texto', () => {
    render(
      <Panel title="Conexiones analizadas" subtitle="Unidad: flujos completados" testId="events">
        <p>contenido</p>
      </Panel>,
    );

    expect(screen.getByRole('heading', { level: 2, name: 'Conexiones analizadas' })).toBeVisible();
    expect(screen.getByText('Unidad: flujos completados')).toBeVisible();
    expect(screen.getByText('contenido')).toBeVisible();
  });

  it('coloca las herramientas en el encabezado del panel', () => {
    render(
      <Panel title="Reglas" tools={<button type="button">Nueva</button>}>
        <hr />
      </Panel>,
    );

    const heading = screen.getByRole('heading', { level: 2, name: 'Reglas' });
    const header = heading.closest('header');
    expect(header).not.toBeNull();
    expect(within(header as HTMLElement).getByRole('button', { name: 'Nueva' })).toBeVisible();
  });
});

describe('Badge', () => {
  it('anuncia el texto del estado y no deja el tono como única señal', () => {
    const { container } = render(<Badge tone="block">BLOCK</Badge>);
    expect(screen.getByText('BLOCK')).toBeVisible();
    expect(container.querySelector('span[class*="mark"]')).not.toBeNull();
  });

  it('omite el punto cuando el tono no es de estado', () => {
    const { container } = render(<Badge dot={false}>prioridad 100</Badge>);
    expect(container.querySelector('span[class*="mark"]')).toBeNull();
    expect(screen.getByText('prioridad 100')).toBeVisible();
  });

  it('expone el título que explica el estado', () => {
    render(<Badge title="nombres discrepantes">SNI≠Host</Badge>);
    expect(screen.getByText('SNI≠Host')).toHaveAttribute('title', 'nombres discrepantes');
  });
});

describe('KeyValue', () => {
  it('usa una lista de definiciones con término y valor', () => {
    render(
      <KeyValue
        rows={[
          { label: 'HEAD guardado', value: 'r0002' },
          { label: 'Correlación', value: 'Desconocida' },
        ]}
      />,
    );

    expect(screen.getByText('HEAD guardado').tagName).toBe('DT');
    expect(screen.getByText('r0002').tagName).toBe('DD');
    expect(screen.getByText('Desconocida')).toBeVisible();
  });
});

describe('Callout', () => {
  it('se anuncia como alerta cuando informa de un fallo', () => {
    render(
      <Callout tone="fail" role="alert" title="No se pudo evaluar">
        la fuente está vacía
      </Callout>,
    );

    const alert = screen.getByRole('alert');
    expect(within(alert).getByText('No se pudo evaluar')).toBeVisible();
    expect(within(alert).getByText('la fuente está vacía')).toBeVisible();
  });

  it('se anuncia como estado cuando solo informa', () => {
    render(<Callout tone="info">guardar no aplica cambios de red</Callout>);
    expect(screen.getByRole('status')).toHaveTextContent('guardar no aplica cambios de red');
  });
});

describe('SectionTitle', () => {
  it('se pinta como párrafo, no como encabezado de la jerarquía del documento', () => {
    render(<SectionTitle>Evidencia determinista</SectionTitle>);
    expect(screen.getByText('Evidencia determinista').tagName).toBe('P');
    expect(screen.queryByRole('heading', { name: 'Evidencia determinista' })).toBeNull();
  });
});

describe('DataTable', () => {
  const columns = ['Momento (UTC)', 'Origen', 'Decisión'];

  it('publica cabeceras de columna y celdas en el orden recibido', () => {
    render(
      <DataTable
        label="Eventos y decisiones"
        columns={columns}
        rows={[
          ['2026-01-01 00:00:00', '10.0.0.1', 'ALLOW'],
          ['2026-01-01 00:00:05', '10.0.0.2', 'BLOCK'],
        ]}
      />,
    );

    const table = screen.getByRole('table', { name: 'Eventos y decisiones' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(columns);
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(table).getByText('10.0.0.2')).toBeVisible();
  });

  it('marca la fila seleccionada sin cambiar el orden', () => {
    const { container } = render(
      <DataTable
        label="Reglas"
        columns={['Regla']}
        rows={[['a'], ['b'], ['c']]}
        selectedIndex={1}
      />,
    );

    const rows = container.querySelectorAll('tbody tr');
    expect(rows[1]?.className).toContain('selected');
    expect(rows[0]?.className).not.toContain('selected');
    expect(rows[2]?.className).not.toContain('selected');
  });
});

describe('TableFoot', () => {
  it('muestra el recuento a la izquierda y la página a la derecha', () => {
    render(<TableFoot left="6 de 6 eventos (filtrados / total)" right="Página 1 de 1" />);
    expect(screen.getByText('6 de 6 eventos (filtrados / total)')).toBeVisible();
    expect(screen.getByText('Página 1 de 1')).toBeVisible();
  });
});

describe('Expander', () => {
  it('empieza cerrado y se abre al pulsar el resumen', async () => {
    const user = userEvent.setup();
    render(
      <Expander summary="Traza de evaluación">
        <p>traza</p>
      </Expander>,
    );

    const summary = screen.getByText('Traza de evaluación');
    expect(summary.closest('details')).not.toHaveAttribute('open');
    await user.click(summary);
    expect(summary.closest('details')).toHaveAttribute('open');
    expect(screen.getByText('traza')).toBeVisible();
  });
});

describe('Pagination', () => {
  it('no avisa de un cambio cuando ya está en el extremo', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Pagination page={1} pages={3} onChange={onChange} />);

    expect(screen.getByLabelText('Página anterior')).toBeDisabled();
    await user.click(screen.getByLabelText('Página anterior'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('recorta al rango publicado y avisa con el número de página', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Pagination page={2} pages={3} onChange={onChange} />);

    await user.click(screen.getByLabelText('Página siguiente'));
    expect(onChange).toHaveBeenCalledWith(3);

    const input = screen.getByRole('spinbutton', { name: /Página/ });
    await user.clear(input);
    await user.type(input, '9');
    expect(onChange).toHaveBeenLastCalledWith(3);
  });

  it('muestra el total de páginas en texto', () => {
    render(<Pagination page={1} pages={4} onChange={() => undefined} />);
    expect(screen.getByText('de 4')).toBeVisible();
  });
});
