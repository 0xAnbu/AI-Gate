import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { setApiBaseUrl } from '../src/api/client';
import { fetchRuleDraft, fetchRuleSchema } from '../src/features/rules/api';
import { RulesPage } from '../src/pages/rules/RulesPage';

/**
 * Comprobación de `/reglas` contra el backend REAL y el proxy de desarrollo.
 *
 * Se ejecuta solo con `AIGATE_LIVE=1`, porque necesita el servidor en marcha:
 *
 *   .venv/bin/python -m aigate.api --port 8501     # API
 *   npm run dev                                    # consola en 127.0.0.1:5173
 *   AIGATE_LIVE=1 npx vitest run tests/rules-live.test.tsx
 *
 * Verifica que la página se renderiza con el borrador y el contrato del editor
 * que publica el backend, y que las peticiones que emite son exactamente las del
 * contrato (`/rules/schema` y `/rules/draft`).
 */
const LIVE = process.env.AIGATE_LIVE === '1';
const PROXY = process.env.AIGATE_DEV_PROXY ?? 'http://127.0.0.1:5173/api/v1';

describe.skipIf(!LIVE)('vista de reglas contra el backend real', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renderiza el borrador y pide el esquema del editor al backend', async () => {
    setApiBaseUrl(PROXY);
    const [schema, draft] = await Promise.all([fetchRuleSchema(), fetchRuleDraft()]);
    expect(schema.kinds.length).toBeGreaterThan(0);
    expect(schema.selectorTable.length).toBeGreaterThan(0);

    const requested: string[] = [];
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      requested.push(typeof input === 'string' ? input : String(input));
      return realFetch(input, init);
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <RulesPage />
      </QueryClientProvider>,
    );

    expect(await screen.findByText(`versión ${draft.version}`)).toBeInTheDocument();
    expect(await screen.findByText('Nueva regla')).toBeInTheDocument();
    for (const rule of draft.rules) {
      expect(await screen.findAllByText(rule.id)).not.toHaveLength(0);
    }
    expect(screen.getAllByText(schema.selectorTable[0]?.selector ?? '').length).toBeGreaterThan(0);

    expect(requested.some((url) => url.endsWith('/rules/schema'))).toBe(true);
    expect(requested.some((url) => url.endsWith('/rules/draft'))).toBe(true);
  });
});
