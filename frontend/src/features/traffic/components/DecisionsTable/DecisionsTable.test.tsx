import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { TrafficDecision } from '../../types';
import { DecisionsTable } from './DecisionsTable';

const DECISIONS: TrafficDecision[] = [
  {
    eventId: 'evt-001',
    ts: 1714556000,
    endpoint: '10.0.0.5:51000 → 93.184.216.34:443',
    protocol: 'tcp',
    direction: 'outbound',
    category: 'PROVIDER_API',
    action: 'ALLOW',
    basis: 'rule',
    ruleId: 'r-allow-provider',
    reason: 'whitelist r-allow-provider: destino declarado',
    scopeAgent: 'lab-agent',
    scopeProvenance: 'historical',
    mlStatus: 'ok',
  },
  {
    eventId: 'evt-002',
    ts: null,
    endpoint: '10.0.0.5:52000 → 1.1.1.1:53',
    protocol: 'udp',
    direction: 'outbound',
    category: 'sin evidencia',
    action: 'BLOCK',
    basis: 'default',
    ruleId: null,
    reason: '',
    scopeAgent: null,
    scopeProvenance: 'unknown',
    mlStatus: 'disabled',
  },
];

function renderTable(overrides: Partial<Parameters<typeof DecisionsTable>[0]> = {}) {
  const onSelect = vi.fn();
  render(
    <DecisionsTable
      decisions={DECISIONS}
      selectedEventId={null}
      onSelect={onSelect}
      loading={false}
      error={null}
      onRetry={vi.fn()}
      available
      {...overrides}
    />,
  );
  return { onSelect };
}

describe('DecisionsTable', () => {
  it('pinta las cinco columnas del contrato con los motivos del backend', () => {
    renderTable();
    const table = screen.getByRole('table');
    for (const header of ['Evento', 'Categoría', 'Acción', 'Procedencia', 'Motivos']) {
      expect(within(table).getByRole('columnheader', { name: header })).toBeInTheDocument();
    }
    expect(within(table).getByText('evt-001')).toBeInTheDocument();
    expect(within(table).getByText('lab-agent')).toBeInTheDocument();
    expect(within(table).getByText('historical')).toBeInTheDocument();
    expect(within(table).getByText(/whitelist r-allow-provider/)).toBeInTheDocument();
    expect(within(table).getByText('el backend no declaró motivo')).toBeInTheDocument();
  });

  it('selecciona la fila con el teclado (Enter y espacio)', async () => {
    const { onSelect } = renderTable();

    const first = screen.getByText('evt-001').closest('tr');
    expect(first).not.toBeNull();
    first?.focus();
    expect(first).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledWith('evt-001');

    await userEvent.keyboard(' ');
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('distingue «sin monitorizar» de «tráfico ausente»', () => {
    renderTable({ available: false, decisions: [] });
    expect(screen.getByText(/Selecciona una fuente y pulsa «Monitorizar»/)).toBeInTheDocument();
  });

  it('explica que la monitorización no devolvió decisiones', () => {
    renderTable({ decisions: [] });
    expect(screen.getByText(/La monitorización no devolvió ninguna decisión/)).toBeInTheDocument();
  });
});
