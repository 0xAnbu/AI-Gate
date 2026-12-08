import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Loading } from './Loading';

describe('Loading', () => {
  it('anuncia la espera con el texto indicado', () => {
    render(<Loading label="Consultando capacidades" detail="/api/v1/system/capabilities" />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Consultando capacidades');
    expect(status).toHaveTextContent('/api/v1/system/capabilities');
    expect(status).toHaveAttribute('aria-live', 'polite');
  });
});
