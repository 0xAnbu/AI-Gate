/** Une nombres de clase descartando los falsos (`undefined`, `false`, cadena vacía). */
export function cx(...names: readonly (string | false | null | undefined)[]): string {
  return names.filter((name): name is string => Boolean(name)).join(' ');
}
