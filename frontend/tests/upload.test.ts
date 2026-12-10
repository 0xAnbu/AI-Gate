import { describe, expect, it } from 'vitest';

import { checkUploadFile, safeFileName, UPLOAD_CODES, UPLOAD_MAX_BYTES } from '../src/api/upload';

/**
 * Comprobación previa de la carga (F02: upload, validación y deduplicación).
 *
 * El servidor sigue siendo la autoridad —vuelve a comprobar tamaño, formato y contenido, y nombra
 * la fuente por el `sha256` del contenido—, pero un fichero que no puede aceptarse no debe viajar:
 * el rechazo es local, inmediato y con código estable.
 */

function fileOf(name: string, bytes: number): File {
  return new File([new Uint8Array(bytes)], name, { type: 'application/json' });
}

describe('límites de la carga', () => {
  it('acepta los formatos de eventos del contrato por debajo del límite', () => {
    for (const name of ['eventos.json', 'eventos.jsonl', 'eventos.yaml', 'eventos.yml']) {
      expect(checkUploadFile(fileOf(name, 1024))).toBeNull();
    }
  });

  it('rechaza un fichero que supera 5 MiB sin enviarlo', () => {
    const rejection = checkUploadFile(fileOf('grande.json', UPLOAD_MAX_BYTES + 1));
    expect(rejection?.code).toBe(UPLOAD_CODES.tooLarge);
    expect(rejection?.message).toContain('5 MiB');
    expect(rejection?.message).toContain('no se ha enviado');
  });

  it('acepta exactamente el límite y rechaza un byte más', () => {
    expect(checkUploadFile(fileOf('limite.json', UPLOAD_MAX_BYTES))).toBeNull();
    expect(checkUploadFile(fileOf('limite.json', UPLOAD_MAX_BYTES + 1))?.code).toBe(
      UPLOAD_CODES.tooLarge,
    );
  });

  it('rechaza un tipo que no es de eventos, con su código', () => {
    expect(checkUploadFile(fileOf('eventos.exe', 10))?.code).toBe(UPLOAD_CODES.unsupportedType);
    expect(checkUploadFile(fileOf('eventos', 10))?.code).toBe(UPLOAD_CODES.unsupportedType);
    expect(checkUploadFile(fileOf('eventos.exe.json', 10))).toBeNull();
  });

  it('rechaza un fichero vacío', () => {
    expect(checkUploadFile(fileOf('vacio.json', 0))?.code).toBe(UPLOAD_CODES.empty);
  });
});

describe('nombre hostil del fichero', () => {
  it('se queda con el último segmento y descarta la ruta', () => {
    expect(safeFileName('../../etc/passwd.json')).toBe('passwd.json');
    expect(safeFileName('C:\\Windows\\System32\\eventos.json')).toBe('eventos.json');
    expect(safeFileName('/var/tmp/eventos.jsonl')).toBe('eventos.jsonl');
  });

  it('quita caracteres de control y marcas de dirección', () => {
    expect(safeFileName('even\u0000tos\u202e.json')).toBe('eventos.json');
    expect(safeFileName('linea\nnueva.json')).toBe('lineanueva.json');
  });

  it('acota el largo del nombre sin perder la extensión', () => {
    const long = `${'a'.repeat(400)}.json`;
    const safe = safeFileName(long);
    expect(safe.length).toBeLessThanOrEqual(120);
    expect(safe.endsWith('.json')).toBe(true);
    // Un nombre así sigue siendo cargable: el formato se lee de la extensión conservada.
    expect(checkUploadFile(fileOf(long, 10))).toBeNull();
  });
});
