/**
 * Ayudas de estrechamiento para las respuestas que el contrato publica sin esquema.
 *
 * El contrato declara `additionalProperties: true` en tres sitios que la consola consume
 * (`/execution/status`, `/enforcement/status` y los campos extra de `/traffic/monitor`), así
 * que sus tipos generados son `{[clave: string]: unknown}`. Aquí se convierten una sola vez en
 * tipos estrechos, sin `any` y sin `as` sobre datos de red.
 */

/** `true` si el valor es un objeto JSON con forma de diccionario. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Texto del campo, o el valor por defecto si no es una cadena. */
export function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/** Número del campo, o `null` si no es un número finito. */
export function numberOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Booleano del campo; cualquier otra cosa es `false` (nunca se asume verdad). */
export function flag(value: unknown): boolean {
  return value === true;
}

/** Diccionario de recuentos, descartando entradas que no sean números. */
export function counts(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  const result: Record<string, number> = {};
  for (const [name, amount] of Object.entries(value)) {
    const parsed = numberOf(amount);
    if (parsed !== null) result[name] = parsed;
  }
  return result;
}
