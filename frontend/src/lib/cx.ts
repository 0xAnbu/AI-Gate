/** Une nombres de clase CSS Modules omitiendo los falsos, sin dependencias. */
export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter((value): value is string => Boolean(value)).join(' ');
}
