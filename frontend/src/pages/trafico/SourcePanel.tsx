import { useId, useState } from 'react';

import type { MonitorResult, SourceOut } from '../../api/traffic';
import { Callout } from '../../components/ui/Callout/Callout';
import { Icon } from '../../components/ui/Icon/Icon';
import { Select } from '../../components/ui/Form/Select';
import { Toggle } from '../../components/ui/Form/Toggle';
import { KeyValue } from '../../components/ui/KeyValue/KeyValue';
import { Panel } from '../../components/ui/Panel/Panel';
import { EmptyState } from '../../components/ui/States/States';
import { SOURCE_CHIPS } from '../../presentation/source';
import styles from './TraficoPage.module.css';

export interface SourcePanelProps {
  readonly sources: readonly SourceOut[];
  readonly selected: SourceOut | null;
  readonly onSelectSource: (id: string) => void;
  /** Revisiones guardadas que se pueden evaluar además de `head`. */
  readonly revisions: readonly string[];
  readonly ref: string;
  readonly onSelectRef: (ref: string) => void;
  readonly manifestAgent: boolean;
  readonly onManifestAgent: (value: boolean) => void;
  /** Intervalo observado de la fuente, ya formateado; `null` = sin timestamps. */
  readonly interval: string | null;
  readonly monitor: MonitorResult | null;
  readonly error: string | null;
  readonly onUpload: (file: File) => void;
  readonly uploading: boolean;
  readonly uploadError: string | null;
}

/**
 * Panel «Fuente y modo» (`traffic._source_panel`).
 *
 * Ningún control inventa datos: la selección de fuente y de revisión son opciones publicadas por
 * el servidor, la huella es la del cálculo que se está viendo y el intervalo sale de los
 * timestamps de los eventos. La evidencia ML queda **deshabilitada** porque el contrato todavía no
 * publica si hay bundle E5 (hueco registrado en la evidencia de T04).
 */
export function SourcePanel({
  sources,
  selected,
  onSelectSource,
  revisions,
  ref,
  onSelectRef,
  manifestAgent,
  onManifestAgent,
  interval,
  monitor,
  error,
  onUpload,
  uploading,
  uploadError,
}: SourcePanelProps) {
  const uploadId = `upload-${useId()}`;
  const [over, setOver] = useState(false);
  const refOptions = [
    { value: 'head', label: 'HEAD guardado' },
    ...revisions.map((id) => ({ value: id, label: id })),
  ];
  return (
    <Panel
      title="Fuente y modo"
      subtitle="Qué datos se evalúan y con qué revisión"
      variant="side"
      testId="panel-side-source"
      tourId="source-panel"
    >
      {sources.length === 0 ? (
        <EmptyState title="No hay fuentes disponibles: ni fixtures ni inventario privado." />
      ) : (
        <Select
          label="Fuente de tráfico"
          testId="src-id"
          value={selected?.id ?? ''}
          onChange={onSelectSource}
          options={sources.map((source) => ({ value: source.id, label: source.label }))}
          help="Solo fuentes listadas por el servidor: fixtures públicos, ficheros cargados aquí y sesiones del inventario privado (replay)."
        />
      )}
      {selected?.kind === 'replay' ? (
        <Toggle
          label="Nombrar el perímetro registrado como lab-agent"
          checked={manifestAgent}
          onChange={onManifestAgent}
          help="Como la CLI documentada (--agent lab-agent). Desactivado: nombre del netns."
        />
      ) : null}
      <Toggle
        label="Evidencia ML (modelo E5)"
        checked={false}
        onChange={() => undefined}
        disabled
        testId="use-model"
        help="El contrato no publica si hay bundle E5 en models/flow-classifier: el control se declara no disponible en vez de ofrecer una opción que no se puede cumplir."
      />
      <Select
        label="Revisión evaluada (MONITOR)"
        testId="monitor-ref"
        value={ref}
        onChange={onSelectRef}
        options={refOptions}
        help="MONITOR usa revisiones guardadas; el borrador se evalúa en Reglas → Simulación."
      />
      {/*
        Zona de arrastre del baseline (`aigate.css:504` y `.drop` del prototipo): borde
        discontinuo, textura textil y acción explícita. El `input` real cubre la zona con opacidad
        0 —sigue siendo el control, con su etiqueta y su foco de teclado— para que el fichero se
        cargue por el mismo camino que antes (`POST /sources/upload`).
      */}
      <div
        className={styles.dropzone}
        data-testid="upload-dropzone"
        data-over={over ? 'true' : undefined}
        data-uploading={uploading ? 'true' : undefined}
        onDragOver={(event) => {
          event.preventDefault();
          if (!uploading) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          const file = event.dataTransfer.files[0];
          if (!uploading && file !== undefined) onUpload(file);
        }}
      >
        <input
          id={uploadId}
          className={styles.dropzoneInput}
          type="file"
          accept=".json,.jsonl,.yaml,.yml"
          disabled={uploading}
          aria-labelledby={`${uploadId}-label`}
          data-testid="upload-events"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file !== undefined) onUpload(file);
          }}
        />
        <span className={styles.dropzoneBody}>
          <span className={styles.dropzoneIcon} aria-hidden="true">
            <Icon name="upload" size={18} />
          </span>
          <span className={styles.dropzoneText}>
            <span className={styles.dropzoneTitle} id={`${uploadId}-label`}>
              Cargar eventos E6 (JSON, JSONL o YAML, máx. 5 MiB)
            </span>
            <span className={styles.dropzoneHint}>Arrastra el fichero aquí o pulsa «Examinar»</span>
          </span>
        </span>
        <span className={styles.dropzoneButton} aria-hidden="true">
          Examinar
        </span>
      </div>
      {uploadError === null ? null : (
        <Callout tone="fail" role="alert">
          {uploadError}
        </Callout>
      )}
      {error === null ? null : (
        <Callout tone="fail" role="alert">
          {error}
        </Callout>
      )}
      {selected === null || monitor === null ? null : (
        <KeyValue
          testId="source-summary"
          rows={[
            { label: 'Origen', value: (SOURCE_CHIPS[selected.kind] ?? 'SIN FUENTE').toLowerCase() },
            { label: 'Detalle', value: selected.detail },
            { label: 'Intervalo', value: interval ?? 'sin timestamps' },
            {
              label: 'Huella',
              value: <code className={styles.code}>{monitor.sourceFingerprint ?? '—'}</code>,
            },
          ]}
        />
      )}
      {monitor === null
        ? null
        : monitor.revisions.notes.map((note) => (
            <Callout key={note} tone="warn">
              {note}
            </Callout>
          ))}
    </Panel>
  );
}
