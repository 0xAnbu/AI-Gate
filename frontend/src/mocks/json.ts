/**
 * Guardas mínimas para leer cuerpos JSON del contrato en el modo simulado.
 *
 * Un único módulo canónico: `isRecord` solo prueba que el valor es un objeto
 * JSON (no un array ni `null`); cada campo se comprueba donde se usa, así que
 * ningún `Record<string, unknown>` se presenta como si ya tuviera forma.
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Texto no vacío o `null`: el contrato nunca devuelve cadenas en blanco. */
export function asText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** Lista de textos, descartando lo que no sea texto. */
export function asTextList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const text = asText(item);
    return text === null ? [] : [text];
  });
}
