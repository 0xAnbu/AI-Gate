import type { SourceOut } from '../api/traffic';

/**
 * Fuente elegida por defecto, con la misma regla que el baseline
 * (`src/aigate/dashboard/state.py:34-41`): el fixture del laboratorio si existe; si no, la
 * primera fuente publicada. Sin fuentes no se inventa ninguna.
 */
export const DEFAULT_SOURCE_ID = 'fixture:events-lab-e7.json';

/** Etiqueta de la cabecera para cada tipo de fuente (`traffic.KIND_CHIP`). */
export const SOURCE_CHIPS: Readonly<Record<string, string>> = {
  fixture: 'FIXTURE SINTÉTICO',
  upload: 'FICHERO CARGADO',
  replay: 'REPLAY HISTÓRICO',
};

export function pickSource(sources: readonly SourceOut[]): SourceOut | null {
  return sources.find((source) => source.id === DEFAULT_SOURCE_ID) ?? sources[0] ?? null;
}

/** Etiqueta del chip de fuente; sin fuente se declara explícitamente. */
export function sourceChipLabel(source: SourceOut | null): string {
  if (source === null) return 'SIN FUENTE';
  return SOURCE_CHIPS[source.kind] ?? 'SIN FUENTE';
}
