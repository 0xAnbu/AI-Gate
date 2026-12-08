import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { TrafficSource } from '../../types';
import { SourcePicker } from './SourcePicker';

const SOURCES: TrafficSource[] = [
  {
    id: 'fixture:events-lab.json',
    kind: 'fixture',
    label: 'Fixture sintético · events-lab.json',
    detail: 'FIXTURE público, no captura',
  },
  {
    id: 'replay:20260501T101500Z-lab',
    kind: 'replay',
    label: 'Replay · 20260501T101500Z-lab',
    detail: 'sesión histórica privada · AGENT_ASSOCIATED_SESSION',
  },
];

function renderPicker(overrides: Partial<Parameters<typeof SourcePicker>[0]> = {}) {
  const onSelect = vi.fn();
  const onUpload = vi.fn();
  render(
    <SourcePicker
      sources={SOURCES}
      selectedId={null}
      onSelect={onSelect}
      loading={false}
      error={null}
      onRetry={vi.fn()}
      onUpload={onUpload}
      uploading={false}
      uploadError={null}
      accepted={null}
      {...overrides}
    />,
  );
  return { onSelect, onUpload };
}

describe('SourcePicker', () => {
  it('lista las fuentes del servidor con su tipo, etiqueta y detalle', () => {
    renderPicker();
    expect(screen.getByRole('radio', { name: /events-lab\.json/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /20260501T101500Z-lab/i })).toBeInTheDocument();
    expect(screen.getByText('FIXTURE público, no captura')).toBeInTheDocument();
    expect(screen.getByText('fixture:events-lab.json')).toBeInTheDocument();
  });

  it('permite elegir fuente solo con teclado y anuncia la selección', async () => {
    const { onSelect } = renderPicker();

    await userEvent.tab();
    const first = screen.getByRole('radio', { name: /events-lab\.json/i });
    expect(first).toHaveFocus();

    // Las flechas mueven la elección entre radios nativos del mismo grupo.
    await userEvent.keyboard('{ArrowDown}');
    expect(onSelect).toHaveBeenCalledWith('replay:20260501T101500Z-lab');
  });

  it('avisa antes de enviar un fichero con extensión no admitida', async () => {
    const { onUpload } = renderPicker();
    const user = userEvent.setup({ applyAccept: false });
    const file = new File(['{}'], 'eventos.txt', { type: 'text/plain' });

    await user.upload(screen.getByLabelText('Subir eventos E6'), file);

    expect(await screen.findByText(/Extensión no admitida/)).toBeInTheDocument();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('avisa antes de enviar un fichero que supera el límite del backend', async () => {
    const { onUpload } = renderPicker();
    const oversized = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'eventos.json', {
      type: 'application/json',
    });

    await userEvent.upload(screen.getByLabelText('Subir eventos E6'), oversized);

    expect(await screen.findByText(/supera 5 MiB/)).toBeInTheDocument();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('envía al backend un fichero admitido', async () => {
    const { onUpload } = renderPicker();
    const file = new File(['{"events":[]}'], 'eventos.json', { type: 'application/json' });

    await userEvent.upload(screen.getByLabelText('Subir eventos E6'), file);

    expect(onUpload).toHaveBeenCalledWith(file);
  });

  it('describe el vacío real cuando el servidor no publica fuentes', () => {
    renderPicker({ sources: [] });
    expect(
      screen.getByText('El servidor no declara ninguna fuente de tráfico'),
    ).toBeInTheDocument();
  });
});
