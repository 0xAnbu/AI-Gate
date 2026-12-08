/**
 * Tipos del contrato, derivados del OpenAPI generado.
 *
 * Nunca se escriben a mano: si el backend cambia un esquema, `npm run gen:api`
 * regenera `generated/schema.d.ts` y TypeScript señala cada uso afectado.
 */

import type { components } from './generated/schema';

export type HealthResponse = components['schemas']['HealthResponse'];
export type CapabilitiesResponse = components['schemas']['CapabilitiesResponse'];
export type CapabilityItem = components['schemas']['CapabilityItem'];
export type SessionResponseBody = components['schemas']['SessionResponse'];

/** Los cinco estados del mandato (REFACTOR.md §6: nunca un booleano ambiguo). */
export type CapabilityState = CapabilityItem['state'];
