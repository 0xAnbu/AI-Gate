import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ProgressBar } from './ProgressBar';

describe('ProgressBar', () => {
  it('expone valor, mínimo y máximo accesibles', () => {
    render(<ProgressBar label="Capacidades disponibles" value={3} max={4} showValue />);
    const bar = screen.getByRole('progressbar', { name: 'Capacidades disponibles' });
    expect(bar).toHaveAttribute('aria-valuenow', '3');
    expect(bar).toHaveAttribute('aria-valuemin', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '4');
    expect(screen.getByText('75%')).toBeInTheDocument();
  });

  it('acota los valores fuera de rango en lugar de dibujar de más', () => {
    render(<ProgressBar label="Progreso" value={140} max={100} />);
    const bar = screen.getByRole('progressbar', { name: 'Progreso' });
    expect(bar).toHaveAttribute('aria-valuenow', '100');
  });

  it('sin valor determinado no anuncia un número falso', () => {
    render(<ProgressBar label="Preparando" indeterminate />);
    const bar = screen.getByRole('progressbar', { name: 'Preparando' });
    expect(bar).not.toHaveAttribute('aria-valuenow');
  });
});
