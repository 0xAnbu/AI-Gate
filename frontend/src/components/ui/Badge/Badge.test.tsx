import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Badge } from './Badge';

describe('Badge', () => {
  it('muestra el texto del estado, no solo el color', () => {
    render(<Badge tone="block">BLOCK</Badge>);
    expect(screen.getByText('BLOCK')).toBeInTheDocument();
  });

  it('expone el tono para que el estilo sea sustituible sin tocar lógica', () => {
    render(<Badge tone="allow">disponible</Badge>);
    expect(screen.getByText('disponible').closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'allow',
    );
  });

  it('acompaña el estado con un icono accesible cuando se indica', () => {
    render(
      <Badge tone="allow" icon="check">
        bloqueo verificado
      </Badge>,
    );
    const badge = screen.getByText('bloqueo verificado').closest('[data-tone]');
    expect(badge?.querySelector('svg')).not.toBeNull();
  });

  it('distingue los cuatro estados de seguridad del sistema', () => {
    render(
      <>
        <Badge tone="allow">ALLOW</Badge>
        <Badge tone="block">BLOCK</Badge>
        <Badge tone="alert">ALERT</Badge>
        <Badge tone="review">REVIEW</Badge>
      </>,
    );
    const tones = ['allow', 'block', 'alert', 'review'].map((tone) =>
      screen.getByText(tone.toUpperCase()).closest('[data-tone]')?.getAttribute('data-tone'),
    );
    expect(tones).toEqual(['allow', 'block', 'alert', 'review']);
  });
});
