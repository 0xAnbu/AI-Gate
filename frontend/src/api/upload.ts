/**
 * Límites de la carga de eventos, comprobados **antes** de enviar nada.
 *
 * El servidor es la autoridad (`POST /sources/upload` vuelve a comprobar tamaño, formato y
 * contenido, y nombra el fichero por su `sha256`), pero un fichero que no puede aceptarse no debe
 * viajar: la consola lo rechaza con un código estable propio, sin red y sin tocar el disco.
 *
 * Los nombres son deliberadamente distintos de los del contrato (`validation_failed`) para que el
 * operador y la evidencia distingan «lo rechacé yo sin enviarlo» de «el servidor lo rechazó».
 */

/** Tope duro de la carga (`aigate.application.services.sources.UPLOAD_MAX_BYTES`). */
export const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;

/** Extensiones admitidas (`UPLOAD_SUFFIXES`): eventos del contrato, nunca artefactos ni código. */
export const UPLOAD_SUFFIXES = ['.json', '.jsonl', '.yaml', '.yml'] as const;

/** Códigos estables de la comprobación previa. */
export const UPLOAD_CODES = {
  tooLarge: 'upload_too_large',
  unsupportedType: 'upload_unsupported_type',
  empty: 'upload_empty',
} as const;

export type UploadCode = (typeof UPLOAD_CODES)[keyof typeof UPLOAD_CODES];

/** Rechazo previo de un fichero: nunca se envió al servidor. */
export class UploadRejection extends Error {
  readonly code: UploadCode;

  constructor(code: UploadCode, message: string) {
    super(message);
    this.name = 'UploadRejection';
    this.code = code;
  }
}

/** Por encima de este largo, el nombre se recorta: un nombre no puede ser una carga útil. */
const MAX_NAME = 120;

/** Caracteres de control (incluye NUL, saltos de línea y las marcas de dirección bidireccional). */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e]/g;

/**
 * Nombre que se envía al servidor, derivado del que eligió el operador pero **sin** su ruta.
 *
 * El nombre del navegador no es de fiar: puede traer rutas (`../../etc/passwd`), separadores de
 * Windows, caracteres de control o marcas de dirección que cambian lo que se lee en pantalla. Aquí
 * se queda el último segmento, sin controles y acotado; el servidor, además, no usa este nombre
 * para nada salvo la extensión —lo que nombra la fuente es el `sha256` del contenido—.
 *
 * El nombre saneado solo sirve para la petición: lo que la consola muestra de una fuente cargada
 * es siempre la etiqueta que publica el servidor.
 */
export function safeFileName(name: string): string {
  const last = name.split(/[\\/]/).pop() ?? '';
  const cleaned = last.replace(CONTROL, '').trim();
  if (cleaned.length <= MAX_NAME) return cleaned;
  // Al recortar se conserva la extensión: es lo único del nombre que el servidor mira, y un
  // nombre recortado sin extensión sería un rechazo por formato que el operador no ha causado.
  const dot = cleaned.lastIndexOf('.');
  const suffix = dot > 0 && cleaned.length - dot <= 8 ? cleaned.slice(dot) : '';
  return `${cleaned.slice(0, Math.max(1, MAX_NAME - suffix.length))}${suffix}`;
}

/** Extensión en minúsculas del nombre saneado (`.json`, `.jsonl`, …), o cadena vacía. */
function suffixOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot).toLowerCase();
}

/**
 * Comprobación previa del fichero elegido.
 *
 * Devuelve `null` si puede enviarse, o el rechazo con su código. Se comprueban las tres cosas que
 * el operador puede corregir sin ayuda: tamaño, formato y fichero vacío.
 */
export function checkUploadFile(file: File): UploadRejection | null {
  const name = safeFileName(file.name);
  const suffix = suffixOf(name);
  if (file.size === 0) {
    return new UploadRejection(UPLOAD_CODES.empty, `El fichero «${name}» está vacío.`);
  }
  if (file.size > UPLOAD_MAX_BYTES) {
    return new UploadRejection(
      UPLOAD_CODES.tooLarge,
      `El fichero «${name}» supera ${UPLOAD_MAX_BYTES / (1024 * 1024)} MiB: no se ha enviado.`,
    );
  }
  if (!(UPLOAD_SUFFIXES as readonly string[]).includes(suffix)) {
    return new UploadRejection(
      UPLOAD_CODES.unsupportedType,
      `Formato no admitido en «${name}»: se aceptan ${UPLOAD_SUFFIXES.join(', ')}.`,
    );
  }
  return null;
}
