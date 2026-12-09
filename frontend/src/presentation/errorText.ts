import { ApiError } from '../api/errors';

/** Texto de un fallo para el operador: el mensaje del contrato cuando lo hay. */
export function messageOf(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Error inesperado al leer los datos.';
}

/** Código estable del fallo, si el contrato lo publicó. */
export function codeOf(error: unknown): string | undefined {
  return error instanceof ApiError ? error.code : undefined;
}
