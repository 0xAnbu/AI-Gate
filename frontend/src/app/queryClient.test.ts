import { describe, expect, it } from 'vitest';

import { createQueryClient } from './queryClient';

describe('política de consulta', () => {
  it('no reintenta mutaciones cuyo desenlace se desconoce', () => {
    const defaults = createQueryClient().getDefaultOptions();
    expect(defaults.mutations?.retry).toBe(0);
  });

  it('reintenta una lectura local como mucho una vez', () => {
    const defaults = createQueryClient().getDefaultOptions();
    expect(defaults.queries?.retry).toBe(1);
    expect(defaults.queries?.refetchOnWindowFocus).toBe(false);
  });
});
