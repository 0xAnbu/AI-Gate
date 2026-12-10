import { useId, useState } from 'react';

import { Icon } from '../Icon/Icon';
import styles from './Dropzone.module.css';

export interface DropzoneProps {
  /** Texto principal: qué se carga y en qué formato. */
  readonly title: string;
  readonly hint?: string;
  /** Etiqueta del botón decorativo de la derecha. */
  readonly action?: string;
  /** `data-testid` de la zona de arrastre. */
  readonly testId: string;
  /** `data-testid` del `input` real: es el control que se opera desde las pruebas. */
  readonly inputTestId: string;
  readonly accept?: string;
  readonly disabled?: boolean;
  /** Recibe el fichero elegido o soltado; es el mismo camino para ratón, teclado y arrastre. */
  readonly onFile: (file: File) => void;
}

/**
 * Zona de arrastre para cargar eventos (`POST /sources/upload`).
 *
 * Una sola pieza para las dos vistas que cargan eventos —Tráfico y Reglas → Simulación—: el
 * `input` real cubre la zona con opacidad 0, así que el clic, el foco y el teclado son los del
 * control nativo, y el arrastre suelta el fichero por el mismo camino. La acción de la derecha es
 * decorativa (`aria-hidden`): el control de verdad es el `input`.
 */
export function Dropzone({
  title,
  hint = 'Arrastra el fichero aquí o pulsa «Examinar»',
  action = 'Examinar',
  testId,
  inputTestId,
  accept = '.json,.jsonl,.yaml,.yml',
  disabled = false,
  onFile,
}: DropzoneProps) {
  const titleId = `dropzone-${useId()}-label`;
  const [over, setOver] = useState(false);
  return (
    <div
      className={styles.dropzone}
      data-testid={testId}
      data-over={over ? 'true' : undefined}
      data-uploading={disabled ? 'true' : undefined}
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        const file = event.dataTransfer.files[0];
        if (!disabled && file !== undefined) onFile(file);
      }}
    >
      <input
        className={styles.input}
        type="file"
        accept={accept}
        disabled={disabled}
        aria-labelledby={titleId}
        data-testid={inputTestId}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file !== undefined) onFile(file);
        }}
      />
      <span className={styles.body}>
        <span className={styles.icon} aria-hidden="true">
          <Icon name="upload" size={18} />
        </span>
        <span className={styles.text}>
          <span className={styles.title} id={titleId}>
            {title}
          </span>
          <span className={styles.hint}>{hint}</span>
        </span>
      </span>
      <span className={styles.button} aria-hidden="true">
        {action}
      </span>
    </div>
  );
}
