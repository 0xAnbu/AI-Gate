import { useId, useState } from 'react';

import { Callout } from '../../components/ui/Callout/Callout';
import type { MonitorResult, SourceOut } from '../../api/traffic';
import { Absent } from '../../components/ui/Absent/Absent';
import { Icon } from '../../components/ui/Icon/Icon';
import { Select } from '../../components/ui/Form/Select';
import { Toggle } from '../../components/ui/Form/Toggle';
import { KeyValue } from '../../components/ui/KeyValue/KeyValue';
import { Panel } from '../../components/ui/Panel/Panel';
import { EmptyState, ErrorState } from '../../components/ui/States/States';
import type { UploadNotice } from '../../hooks/useSourceUpload';
import {
  cacheKeyOf,
  identityRows,
  MANIFEST_GAP,
  provenanceRow,
  SOURCE_CHIPS,
} from '../../presentation/source';
import styles from './TraficoPage.module.css';

/** Selección de la URL que el servidor ya no publica: se declara, no se usa. */
export interface SelectionIssue {
  readonly sourceId: string;
  readonly message: string;
  readonly code: string;
}

export interface SourcePanelProps {
  readonly sources: readonly SourceOut[];
  readonly selected: SourceOut | null;
  readonly onSelectSource: (id: string) => void;
  /** Id pedido por la URL que `GET /sources` ya no publica, si lo hay. */
  readonly selectionIssue: SelectionIssue | null;
  /** Revisiones guardadas que se pueden evaluar además de `head`. */
  readonly revisions: readonly string[];
  readonly ref: string;
  readonly onSelectRef: (ref: string) => void;
  readonly manifestAgent: boolean;
  readonly onManifestAgent: (value: boolean) => void;
  /** Score estadístico E5 como evidencia complementaria (`use_model` del baseline). */
  readonly useModel: boolean;
  readonly onUseModel: (value: boolean) => void;
  /** Intervalo observado de la fuente, ya formateado; `null` = sin timestamps. */
  readonly interval: string | null;
  readonly monitor: MonitorResult | null;
  /** Fallo de la lectura o del cálculo, con el código estable que publica el contrato. */
  readonly failure: { readonly message: string; readonly code?: string } | null;
  readonly onUpload: (file: File) => void;
  readonly uploading: boolean;
  /** Resultado visible de la última carga, con su código estable. */
  readonly uploadNotice: UploadNotice | null;
}

/**
 * Panel «Fuente y modo» (`traffic._source_panel`).
 *
 * Ningún control inventa datos: la selección de fuente y de revisión son opciones publicadas por
 * el servidor; la huella, el digest de la revisión y el estado del modelo son los del cálculo que
 * se está viendo; el intervalo sale de los timestamps de los eventos. Dos huecos del contrato se
 * declaran en vez de rellenarse: la identidad del manifiesto v2 y el motivo por el que el
 * interruptor ML no puede estar habilitado sin bundle.
 */
export function SourcePanel({
  sources,
  selected,
  onSelectSource,
  selectionIssue,
  revisions,
  ref,
  onSelectRef,
  manifestAgent,
  onManifestAgent,
  useModel,
  onUseModel,
  interval,
  monitor,
  failure,
  onUpload,
  uploading,
  uploadNotice,
}: SourcePanelProps) {
  const uploadId = `upload-${useId()}`;
  const [over, setOver] = useState(false);
  const refOptions = [
    { value: 'head', label: 'HEAD guardado' },
    ...revisions.map((id) => ({ value: id, label: id })),
  ];
  const identity = identityRows(selected?.id ?? null, monitor, useModel);
  const key = cacheKeyOf(selected === null ? null : { sourceId: selected.id, ref }, monitor, {
    manifestAgent,
    useModel,
  });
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
      {selectionIssue === null ? null : (
        <Callout tone="warn" role="alert">
          {`${selectionIssue.message} (código ${selectionIssue.code})`}
        </Callout>
      )}
      {selected?.kind === 'replay' ? (
        <Toggle
          label="Nombrar el perímetro registrado como lab-agent"
          checked={manifestAgent}
          onChange={onManifestAgent}
          help="Como la CLI documentada (--agent lab-agent). Desactivado: nombre del netns."
        />
      ) : null}
      {/*
        Evidencia ML del modelo E5 (`use_model` del baseline, `state.use_model`). El baseline
        deshabilitaba el interruptor cuando no había bundle, consultando el directorio del
        servidor; aquí la disponibilidad la declara el propio motor en la respuesta de MONITOR
        (`ml.states` / `ml.reasons`), así que el control es real y el estado —incluido «absent»—
        se lee del cálculo, nunca se supone.
      */}
      <Toggle
        label="Evidencia ML (modelo E5)"
        checked={useModel}
        onChange={onUseModel}
        testId="use-model"
        tourId="source-use-model"
        help="Score estadístico complementario: no acredita identidad ni bloquea (D-039). Si el bundle E5 no está instalado, el motor publica el estado «absent» y MONITOR sigue siendo determinista."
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
      {uploadNotice === null ? null : (
        <Callout
          tone={
            uploadNotice.kind === 'created'
              ? 'ok'
              : uploadNotice.kind === 'duplicate'
                ? 'info'
                : 'fail'
          }
          role={
            uploadNotice.kind === 'created' || uploadNotice.kind === 'duplicate'
              ? 'status'
              : 'alert'
          }
        >
          <span data-testid="upload-notice" data-code={uploadNotice.code}>
            {uploadNotice.message}
            {` (código ${uploadNotice.code})`}
          </span>
        </Callout>
      )}
      {failure === null ? null : (
        <ErrorState
          title="No se pudo leer la fuente"
          detail={failure.message}
          code={failure.code}
        />
      )}
      {selected === null ? null : (
        <KeyValue
          testId="source-summary"
          rows={[
            { label: 'Origen', value: (SOURCE_CHIPS[selected.kind] ?? 'SIN FUENTE').toLowerCase() },
            { label: 'Detalle', value: selected.detail },
            /*
              Procedencia: el `kind` del documento de eventos y la sesión del inventario, tal como
              los publica MONITOR (`provenance`). Sin procedencia declarada se dice que no hay.
            */
            { label: 'Procedencia', value: provenanceRow(monitor) ?? <Absent /> },
            { label: 'Intervalo', value: interval ?? 'sin timestamps' },
            /*
              «Cargada»: el baseline lo sabía porque cargaba la fuente en el proceso. El contrato
              no publica el instante de carga, así que se declara el hueco en vez de inventarlo.
            */
            { label: 'Cargada', value: <Absent text="sin dato (no publicado por el contrato)" /> },
            {
              label: 'Huella',
              value:
                monitor?.sourceFingerprint == null ? (
                  <Absent />
                ) : (
                  <code className={styles.code}>{monitor.sourceFingerprint}</code>
                ),
            },
            ...(monitor?.sessionLabel == null
              ? []
              : [
                  {
                    label: 'Etiqueta experimental',
                    value: `${monitor.sessionLabel} (sesión)`,
                  },
                ]),
          ]}
        />
      )}
      {monitor === null ? null : (
        <>
          <KeyValue
            testId="source-identity"
            caption="Identidad del cálculo (clave de caché)"
            rows={identity.map((row) => ({
              label: row.label,
              value:
                row.value === null ? <Absent /> : <code className={styles.code}>{row.value}</code>,
            }))}
          />
          {key === null ? null : (
            <p className={styles.cacheKey} data-testid="source-cache-key">
              {key}
            </p>
          )}
          <Callout tone="warn">{MANIFEST_GAP}</Callout>
          {monitor.ml.reasons.map((reason) => (
            <Callout key={reason} tone="warn">
              {reason}
            </Callout>
          ))}
        </>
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
