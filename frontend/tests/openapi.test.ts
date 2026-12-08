// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import snapshot from '../openapi/openapi.json';

const root = resolve(__dirname, '..');

/**
 * Detección de deriva del contrato sin backend: el snapshot es la fuente de los
 * tipos, así que si el snapshot cambió y `schema.d.ts` no se regeneró (o al
 * revés), los tipos comprometidos ya no mencionan rutas o esquemas que sí están
 * en el snapshot. `npm run check:api` es la comprobación completa contra el
 * backend real; esta prueba es la red local en cada `npm test`.
 */
describe('contrato OpenAPI y tipos generados', () => {
  it('cubre las rutas que la consola consume', () => {
    const paths = Object.keys(snapshot.paths);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/api/v1/system/health',
        '/api/v1/system/capabilities',
        '/api/v1/session',
      ]),
    );
  });

  it('declara las rutas del snapshot en los tipos generados', async () => {
    const generated = await readFile(resolve(root, 'src/api/generated/schema.d.ts'), 'utf8');
    for (const path of Object.keys(snapshot.paths)) {
      expect(generated).toContain(`"${path}"`);
    }
  });

  it('declara los esquemas del snapshot en los tipos generados', async () => {
    const generated = await readFile(resolve(root, 'src/api/generated/schema.d.ts'), 'utf8');
    const schemas = Object.keys(snapshot.components?.schemas ?? {});
    expect(schemas.length).toBeGreaterThan(0);
    for (const name of schemas) {
      expect(generated).toContain(`${name}: {`);
    }
  });

  it('mantiene los cinco estados de capacidad del mandato', () => {
    const states = snapshot.components.schemas.CapabilityItem.properties.state.enum;
    expect(states).toEqual([
      'implemented',
      'available',
      'unavailable',
      'unsupported',
      'unvalidated',
    ]);
  });
});
