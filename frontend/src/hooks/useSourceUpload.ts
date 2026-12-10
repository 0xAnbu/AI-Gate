import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';

import { ApiError } from '../api/errors';
import { uploadSource, type SourceOut } from '../api/traffic';
import { checkUploadFile } from '../api/upload';
import { trafficKeys } from './useTraffic';

/**
 * Códigos estables de la carga.
 *
 * `source_created` y `source_duplicate` los emite la consola a partir de la identidad que publica
 * el servidor; el resto son códigos del contrato (`validation_failed`, `source_unavailable`, …) o
 * de la comprobación previa (`upload_*`, en `api/upload.ts`). La interfaz traduce por código, no
 * por el texto del mensaje.
 */
export const UPLOAD_NOTICE_CODES = {
  created: 'source_created',
  duplicate: 'source_duplicate',
} as const;

export type UploadNoticeKind = 'created' | 'duplicate' | 'rejected' | 'failed';

/** Resultado visible de una carga: qué pasó y con qué código se puede citar. */
export interface UploadNotice {
  readonly kind: UploadNoticeKind;
  readonly message: string;
  readonly code: string;
}

/**
 * Carga de eventos del contrato con las garantías de la vista.
 *
 * Cuatro decisiones:
 *
 * - **Se comprueba antes de enviar** (tamaño, formato, fichero vacío): un fichero que no puede
 *   aceptarse no viaja y el rechazo lleva su propio código.
 * - **Ningún reintento**: `mutate` no se repite y la consulta de mutaciones del cliente ya declara
 *   `retry: 0`. Si el desenlace es desconocido, se informa; no se reenvía otra vez a ciegas.
 * - **Deduplicación por identidad**: el servidor nombra la fuente por el `sha256` del contenido,
 *   así que subir dos veces los mismos bytes devuelve la **misma** fuente. La consola lo dice
 *   comparando el id devuelto con los ids publicados **antes** del envío; no calcula ningún hash
 *   ni decide si el contenido es igual.
 * - **Invalidación**: cualquier carga invalida la lista de fuentes y todos los cálculos de MONITOR,
 *   porque una fuente nueva o repetida puede cambiar la identidad de lo que se está mirando.
 */
export function useSourceUpload(
  knownSourceIds: readonly string[],
  onCreated: (source: SourceOut) => void,
) {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<UploadNotice | null>(null);

  const mutation = useMutation({
    mutationFn: ({ file }: { readonly file: File; readonly known: ReadonlySet<string> }) =>
      uploadSource(file),
    onSuccess: (created, variables) => {
      const duplicate = variables.known.has(created.id);
      seenIds.current.add(created.id);
      setNotice({
        kind: duplicate ? 'duplicate' : 'created',
        code: duplicate ? UPLOAD_NOTICE_CODES.duplicate : UPLOAD_NOTICE_CODES.created,
        message: duplicate
          ? `Ese contenido ya estaba cargado (misma huella sha256 de la fuente): se reutiliza «${created.label}» en vez de crear otra.`
          : `Fichero validado y cargado como ${created.id}`,
      });
      onCreated(created);
      void queryClient.invalidateQueries({ queryKey: trafficKeys.sources });
      void queryClient.invalidateQueries({ queryKey: trafficKeys.monitorRoot });
    },
    onError: (error) => {
      setNotice({
        kind: 'failed',
        code: error instanceof ApiError ? error.code : 'upload_failed',
        message:
          error instanceof ApiError
            ? error.message
            : 'La carga no llegó a completarse y su desenlace es desconocido: no se ha reenviado.',
      });
    },
  });

  // Identidades ya vistas en esta sesión: un segundo envío de los mismos bytes devuelve la MISMA
  // fuente, y eso hay que declararlo aunque la lista publicada aún no haya incorporado el id
  // (la consulta se refresca en segundo plano y su llegada no es determinista).
  const seenIds = useRef<Set<string>>(new Set());

  const upload = useCallback(
    (file: File) => {
      const rejection = checkUploadFile(file);
      if (rejection !== null) {
        setNotice({ kind: 'rejected', message: rejection.message, code: rejection.code });
        return;
      }
      const known = new Set(knownSourceIds);
      for (const id of seenIds.current) known.add(id);
      mutation.mutate({ file, known });
    },
    [knownSourceIds, mutation],
  );

  return {
    upload,
    uploading: mutation.isPending,
    notice,
    clearNotice: useCallback(() => setNotice(null), []),
  };
}
