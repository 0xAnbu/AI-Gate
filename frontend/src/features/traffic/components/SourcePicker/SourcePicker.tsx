import { useState } from 'react';

import { Badge } from '../../../../components/ui/Badge/Badge';
import { EmptyState } from '../../../../components/ui/EmptyState/EmptyState';
import { ErrorMessage } from '../../../../components/ui/ErrorMessage/ErrorMessage';
import { Input } from '../../../../components/ui/Input/Input';
import { Loading } from '../../../../components/ui/Loading/Loading';
import type { ErrorDescription } from '../../../../api/errors';
import { cx } from '../../../../lib/cx';
import { UPLOAD_MAX_BYTES, UPLOAD_SUFFIXES } from '../../api';
import type { TrafficSource } from '../../types';
import styles from './SourcePicker.module.css';

export interface SourcePickerProps {
  sources: TrafficSource[];
  selectedId: string | null;
  onSelect: (sourceId: string) => void;
  loading: boolean;
  error: ErrorDescription | null;
  onRetry: () => void;
  onUpload: (file: File) => void;
  uploading: boolean;
  uploadError: ErrorDescription | null;
  /** Fuente aceptada por el backend en la última subida, si hubo. */
  accepted: TrafficSource | null;
  className?: string;
}

const MAX_MIB = UPLOAD_MAX_BYTES / (1024 * 1024);

/**
 * Elección de la fuente de tráfico y subida de eventos E6.
 *
 * Solo presenta lo que el servidor publicó en `/sources`: no descubre rutas, no
 * deduce tipos y no decide si un fichero es admisible. La comprobación de tamaño
 * y extensión que hace aquí es una ayuda para no enviar en balde; el backend
 * vuelve a comprobarla y su veredicto es el que cuenta.
 */
export function SourcePicker({
  sources,
  selectedId,
  onSelect,
  loading,
  error,
  onRetry,
  onUpload,
  uploading,
  uploadError,
  accepted,
  className,
}: SourcePickerProps) {
  const [fileError, setFileError] = useState<string | null>(null);

  const handleFile = (file: File | null) => {
    if (!file) return;
    const suffix = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
    if (!UPLOAD_SUFFIXES.includes(suffix as (typeof UPLOAD_SUFFIXES)[number])) {
      setFileError(
        `Extensión no admitida (${suffix || 'sin extensión'}): ${UPLOAD_SUFFIXES.join(', ')}.`,
      );
      return;
    }
    if (file.size > UPLOAD_MAX_BYTES) {
      setFileError(`El fichero supera ${MAX_MIB} MiB.`);
      return;
    }
    setFileError(null);
    onUpload(file);
  };

  return (
    <div className={cx(styles.picker, className)}>
      <fieldset className={styles.group}>
        <legend className={styles.legend}>Fuentes publicadas por el servidor</legend>
        {loading ? (
          <Loading inline label="Consultando fuentes" detail="/api/v1/sources" />
        ) : error ? (
          <ErrorMessage
            title="No se pudo leer la lista de fuentes"
            error={error}
            onRetry={onRetry}
            retryLabel="Volver a consultar"
          />
        ) : sources.length === 0 ? (
          <EmptyState
            icon="log"
            title="El servidor no declara ninguna fuente de tráfico"
            description="No hay fixtures, subidas ni sesiones en el inventario. Sube un fichero de eventos E6 para que aparezca aquí."
          />
        ) : (
          <ul className={styles.list}>
            {sources.map((source) => (
              <li key={source.id} className={styles.item}>
                <label
                  className={cx(styles.option, source.id === selectedId && styles.optionActive)}
                >
                  <input
                    type="radio"
                    name="traffic-source"
                    className={styles.radio}
                    checked={source.id === selectedId}
                    onChange={() => onSelect(source.id)}
                  />
                  <span className={styles.optionText}>
                    <span className={styles.optionHead}>
                      <Badge tone="info">{source.kind}</Badge>
                      <span className={styles.optionLabel}>{source.label}</span>
                    </span>
                    {source.detail ? (
                      <span className={styles.optionDetail}>{source.detail}</span>
                    ) : null}
                    <code className={styles.optionId}>{source.id}</code>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <div className={styles.upload}>
        <Input
          label="Subir eventos E6"
          type="file"
          accept={UPLOAD_SUFFIXES.join(',')}
          disabled={uploading}
          hint={`JSON, JSONL o YAML de eventos; hasta ${MAX_MIB} MiB. El servidor vuelve a comprobarlo.`}
          error={fileError ?? undefined}
          onChange={(event) => {
            handleFile(event.target.files?.[0] ?? null);
            event.target.value = '';
          }}
        />
        {uploading ? <Loading inline label="Subiendo el fichero al backend" /> : null}
        {uploadError ? (
          <ErrorMessage
            title="El backend rechazó el fichero"
            error={uploadError}
            className={styles.uploadNote}
          />
        ) : null}
        {accepted ? (
          <p className={styles.uploadAccepted} role="status">
            Fuente aceptada: {accepted.label}
          </p>
        ) : null}
      </div>
    </div>
  );
}
