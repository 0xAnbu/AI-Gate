import type { RecomputeCause, Simulation } from '../../api/simulation';
import { causeLabel } from '../../api/simulation';
import { Absent } from '../../components/ui/Absent/Absent';
import { Badge } from '../../components/ui/Badge/Badge';
import { Button } from '../../components/ui/Button/Button';
import { Callout } from '../../components/ui/Callout/Callout';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { rowCells } from '../../components/ui/DataTable/rowCells';
import { Dropzone } from '../../components/ui/Dropzone/Dropzone';
import { Expander } from '../../components/ui/Expander/Expander';
import { Select } from '../../components/ui/Form/Select';
import { Toggle } from '../../components/ui/Form/Toggle';
import { KeyValue } from '../../components/ui/KeyValue/KeyValue';
import { Panel } from '../../components/ui/Panel/Panel';
import { SectionTitle } from '../../components/ui/SectionTitle/SectionTitle';
import { EmptyState } from '../../components/ui/States/States';
import type { UploadNotice } from '../../hooks/useSourceUpload';
import { actionTone } from '../../presentation/traffic';
import { baseLabel, shortDigest } from '../../presentation/rules';
import styles from './ReglasPage.module.css';

export interface SimulationTabProps {
  readonly sources: readonly { readonly id: string; readonly label: string }[];
  readonly sourceId: string;
  readonly onSelectSource: (id: string) => void;
  readonly bases: readonly string[];
  /** Revisiones guardadas, con la descripción que escribió el operador al guardarlas. */
  readonly revisions: readonly { readonly id: string; readonly message: string }[];
  /** Revisión marcada como cabeza: da nombre a la opción `head` del selector. */
  readonly head: string | null;
  readonly base: string;
  readonly onSelectBase: (base: string) => void;
  /** Carga de eventos desde esta vista: es el mismo mecanismo que el panel de fuente. */
  readonly onUpload: (file: File) => void;
  readonly uploading: boolean;
  readonly uploadNotice: UploadNotice | null;
  readonly correlation: { readonly state: string; readonly label: string };
  readonly effectiveRevision: string | null;
  readonly simulation: Simulation | null;
  /** Motivos por los que el resultado ya no describe el estado actual (vacío = vigente). */
  readonly stale: readonly string[];
  /** Estado declarado del modelo de clasificación: viaja en la petición y cambia la identidad del cálculo. */
  readonly useModel: boolean;
  readonly onUseModel: (useModel: boolean) => void;
  /** Qué produjo el resultado que se está viendo; `null` mientras no hay ninguno. */
  readonly recomputed: RecomputeCause | null;
  /** Refresco explícito de un resultado obsoleto: nunca ocurre solo. */
  readonly onRefresh: () => void;
  readonly running: boolean;
  readonly error: string | null;
  readonly onRun: () => void;
}

/**
 * Pestaña «Simulación» (`rules._simulation_tab`).
 *
 * SIMULATE usa las mismas funciones que la CLI y no tiene efecto de red. El resultado se marca
 * OBSOLETO cuando cambió la fuente, la revisión base, el borrador o la configuración ML: un
 * impacto medido sobre otros datos no se presenta como vigente. Sin datos, el plan sigue siendo
 * válido y se dice que no hay impacto empírico.
 *
 * Nada se recalcula solo: cuando el resultado caduca se dice qué cambió, se sigue mostrando el que
 * hay —con su instante y sus huellas— y se ofrece «Recalcular» como refresco explícito. La fila
 * «Origen» publica si el resultado vino de la acción del operador o de ese refresco.
 *
 * El modelo es un estado declarado, no un supuesto: sin `use_model` el motor no consulta el bundle
 * ML y la vista lo dice; no hay ceros que se puedan confundir con una medición.
 */
export function SimulationTab({
  sources,
  sourceId,
  onSelectSource,
  bases,
  revisions,
  head,
  base,
  onSelectBase,
  onUpload,
  uploading,
  uploadNotice,
  correlation,
  effectiveRevision,
  simulation,
  stale,
  useModel,
  onUseModel,
  recomputed,
  onRefresh,
  running,
  error,
  onRun,
}: SimulationTabProps) {
  return (
    <>
      <Panel
        title="Simulación del borrador"
        subtitle="SIMULATE: mismas funciones que la CLI; sin efecto de red"
        testId="panel-sim"
        tourId="simulation-panel"
      >
        <div className={styles.rowSim}>
          <Select
            label="Fuente de datos"
            testId="sim-source"
            value={sourceId}
            onChange={onSelectSource}
            options={
              sources.length === 0
                ? [{ value: '', label: 'Sin fuentes publicadas' }]
                : sources.map((source) => ({ value: source.id, label: source.label }))
            }
          />
          <Select
            label="Revisión base"
            testId="sim-base"
            value={base}
            onChange={onSelectBase}
            options={bases.map((ref) => ({ value: ref, label: baseLabel(ref, revisions, head) }))}
          />
          <Button
            variant="primary"
            icon="science"
            onClick={onRun}
            disabled={running}
            testId="sim-run"
            block
          >
            Simular borrador
          </Button>
        </div>
        {/*
          Cargar eventos aquí evita el viaje a Tráfico para simular sobre otros datos: es el mismo
          mecanismo (`POST /sources/upload`, validación y deduplicación en el servidor) y la fuente
          recién creada pasa a ser la fuente de la simulación.
        */}
        <div className={styles.block} data-tour-id="sim-upload">
          <SectionTitle>Datos de la simulación</SectionTitle>
          <Dropzone
            testId="sim-upload-dropzone"
            inputTestId="sim-upload-events"
            title="Cargar eventos (JSON, JSONL o YAML, máx. 5 MiB)"
            disabled={uploading}
            onFile={onUpload}
          />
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
              <span data-testid="sim-upload-notice" data-code={uploadNotice.code}>
                {uploadNotice.message}
                {` (código ${uploadNotice.code})`}
              </span>
            </Callout>
          )}
        </div>
        {/*
          El modelo es un conmutador declarado (`use_model` del baseline): cambiar de estado cambia
          la identidad del cálculo, así que el resultado anterior queda obsoleto en vez de heredar
          el estado nuevo sin decirlo.
        */}
        <Toggle
          label="Usar el modelo de clasificación en la simulación"
          checked={useModel}
          onChange={onUseModel}
          testId="sim-model"
          help="Viaja como `use_model`. Sin él, el motor no consulta el bundle ML y la simulación no publica scores: es un estado declarado, no un cero."
        />
        {correlation.state === 'reconciled' && effectiveRevision !== null ? (
          <p className={styles.muted}>{`Revisión efectiva reconciliada: ${effectiveRevision}`}</p>
        ) : null}
        {correlation.state === 'reconciled' ||
        correlation.state === 'none' ||
        correlation.state === 'unknown' ? null : (
          <Callout tone="warn">
            {`Revisión efectiva no reconciliada (${correlation.label}): no se ofrece como base; elige una referencia explícita.`}
          </Callout>
        )}
        {error === null ? null : (
          <Callout tone="fail" role="alert">
            {error}
          </Callout>
        )}
        {simulation === null ? (
          <EmptyState title="Pulsa «Simular borrador» para comparar el borrador con la revisión base." />
        ) : (
          <>
            {stale.length === 0 ? null : (
              <div data-testid="sim-stale">
                <Callout tone="warn" role="alert">
                  {`Resultado OBSOLETO: cambió ${stale.join(', ')}. Vuelve a simular.`}
                </Callout>
                {/*
                  Nada se recalcula solo. El resultado viejo sigue a la vista, con su instante, y solo
                  cambia si el operador pulsa «Recalcular» (refresco explícito) o vuelve a simular.
                */}
                <p className={styles.muted} data-testid="sim-no-auto">
                  {`No se recalcula solo: lo que ves se calculó el ${simulation.at} y no describe el estado actual.`}
                </p>
                <Button
                  variant="secondary"
                  icon="refresh"
                  onClick={onRefresh}
                  disabled={running}
                  testId="sim-refresh"
                >
                  Recalcular
                </Button>
              </div>
            )}
            <KeyValue
              testId="sim-summary"
              rows={[
                { label: 'Simulado', value: simulation.at },
                { label: 'Fuente (huella)', value: simulation.key.source ?? '—' },
                {
                  label: 'Base',
                  value:
                    simulation.key.base === null
                      ? '—'
                      : `${simulation.key.base.ref} · ${shortDigest(simulation.key.base.digest)}`,
                },
                {
                  label: 'Borrador',
                  value:
                    simulation.key.candidate === null
                      ? '—'
                      : `v${simulation.key.candidate.version}`,
                },
                {
                  label: 'Modelo ML',
                  // Como el baseline (`key["model"] or "desactivado"`): la ruta del bundle
                  // declarado o el estado ausente declarado. Nunca un cero que parezca medición.
                  value: simulation.key.model ?? 'desactivado',
                },
              ]}
            />
            {/*
              El origen va fuera de `sim-summary`: la lista de datos es la del baseline (orden y
              número de términos congelados en el protocolo visual) y esto es información añadida.
            */}
            <p
              className={styles.muted}
              data-testid="sim-origin"
            >{`Origen del resultado: ${causeLabel(recomputed)}`}</p>
            {simulation.key.model === null ? (
              <div data-testid="sim-model-absent">
                <Callout tone="info">
                  Estado del modelo: sin modelo declarado. Esta simulación no ha usado el modelo de
                  clasificación, así que no publica scores ni ceros que puedan leerse como una
                  medición.
                </Callout>
              </div>
            ) : null}
          </>
        )}
      </Panel>
      <div className={styles.gridWide}>
        <div className={styles.column} data-tour-id="sim-impact-panel">
          {simulation === null ? (
            <Panel
              title="Impacto del borrador"
              subtitle="Sin resultado todavía"
              testId="panel-sim-impact-empty"
            >
              <EmptyState title="Simula el borrador para ver qué decisiones cambiarían sobre los datos." />
            </Panel>
          ) : (
            <Panel
              title="Impacto observado sobre los datos"
              subtitle="Decisiones antes → después"
              testId="panel-sim-impact"
            >
              {simulation.impact === null ? (
                <EmptyState title="Sin fuente de datos: el plan es válido pero no hay impacto empírico." />
              ) : (
                <>
                  <KeyValue
                    rows={[
                      {
                        label: 'Eventos',
                        value: `${simulation.impact.totals.events} (${simulation.impact.unit})`,
                      },
                      {
                        label: 'Cambian de decisión',
                        value: `${simulation.impact.totals.actionChanged}`,
                      },
                      {
                        label: 'Cambian de explicación',
                        value: `${simulation.impact.totals.explanationChanged}`,
                      },
                      { label: 'Sin cambios', value: `${simulation.impact.totals.unchanged}` },
                      {
                        label: 'Transiciones',
                        value: Object.entries(simulation.impact.transitions)
                          .map(([key, amount]) => `${key}: ${amount}`)
                          .join(', ') || <Absent />,
                      },
                      {
                        label: 'Reglas responsables',
                        value: Object.entries(simulation.impact.responsibleRules)
                          .map(([key, amount]) => `${key}: ${amount}`)
                          .join(', ') || <Absent />,
                      },
                    ]}
                  />
                  {simulation.impact.examples.length === 0 ? null : (
                    <DataTable
                      label="Ejemplos"
                      columns={['Evento', 'Destino', 'Antes', 'Después', 'Cambio']}
                      rows={simulation.impact.examples.map((example) =>
                        rowCells(
                          example.eventId,
                          example.destination,
                          <>
                            <Badge tone={actionTone(example.before.action)}>
                              {example.before.action}
                            </Badge>{' '}
                            {example.before.ruleId ?? 'defecto'}
                          </>,
                          <>
                            <Badge tone={actionTone(example.after.action)}>
                              {example.after.action}
                            </Badge>{' '}
                            {example.after.ruleId ?? 'defecto'}
                          </>,
                          example.change,
                        ),
                      )}
                      wrap
                    />
                  )}
                  {simulation.impact.limitations.map((item) => (
                    <Callout key={item} tone="info">
                      {item}
                    </Callout>
                  ))}
                </>
              )}
            </Panel>
          )}
        </div>
        <div className={styles.columnNarrow} data-tour-id="sim-plan-panel">
          {simulation === null ? (
            <Panel
              title="Plan de enforcement"
              subtitle="Sin resultado todavía"
              variant="side"
              testId="panel-side-plan-empty"
            >
              <EmptyState title="Simula el borrador para ver el plan que llegaría al filtro de red." />
            </Panel>
          ) : (
            <Panel
              title="Plan de enforcement"
              subtitle="Traducibilidad de la revisión completa (verificación en laboratorio)"
              variant="side"
              testId="panel-side-plan"
            >
              {simulation.plan === null ? (
                <EmptyState title="El plan no se pudo calcular para esta revisión." />
              ) : (
                <>
                  <SectionTitle>Instalables (orden previsto)</SectionTitle>
                  {simulation.plan.installOrder.length === 0 ? (
                    <p className={styles.muted}>Ninguna regla instalable</p>
                  ) : (
                    <DataTable
                      label="Instalables (orden previsto)"
                      columns={['#', 'Regla', 'Veredicto', 'Excepciones']}
                      rows={simulation.plan.installOrder.map((ruleId, index) => {
                        const entry = simulation.plan?.rules.find((rule) => rule.ruleId === ruleId);
                        const allow = entry?.action === 'ALLOW';
                        return rowCells(
                          `${index + 1}`,
                          ruleId,
                          <Badge tone={allow ? 'allow' : 'block'} dot={false}>
                            {allow ? 'accept' : 'drop'}
                          </Badge>,
                          entry?.exceptions.join(', ') || '—',
                        );
                      })}
                    />
                  )}
                  <SectionTitle>Excluidas y motivos</SectionTitle>
                  {simulation.plan.rules.every((rule) => rule.status === 'translatable') &&
                  simulation.plan.excluded.length === 0 ? (
                    <p className={styles.muted}>Ninguna</p>
                  ) : (
                    <DataTable
                      label="Excluidas y motivos"
                      columns={['Regla', 'Estado', 'Motivo']}
                      rows={[
                        ...simulation.plan.rules
                          .filter((rule) => rule.status !== 'translatable')
                          .map((rule) =>
                            rowCells(
                              rule.ruleId,
                              <Badge
                                tone={rule.status === 'monitor_only' ? 'warn' : 'info'}
                                dot={false}
                              >
                                {rule.status}
                              </Badge>,
                              rule.limitations.concat(rule.conflicts).join('; ') || rule.mechanism,
                            ),
                          ),
                        ...simulation.plan.excluded.map((rule) =>
                          rowCells(
                            rule.ruleId,
                            <Badge tone="info" dot={false}>
                              deshabilitada
                            </Badge>,
                            rule.reason,
                          ),
                        ),
                      ]}
                      wrap
                    />
                  )}
                  <Callout tone="info">{simulation.plan.summary.meaning}</Callout>
                </>
              )}
            </Panel>
          )}
        </div>
      </div>
      <div data-tour-id="sim-plan-table">
        {simulation === null || simulation.plan === null ? (
          <p className={styles.muted}>
            La tabla de traducibilidad aparecerá cuando haya un resultado de la simulación.
          </p>
        ) : (
          <Expander
            summary="Tabla selector → decisión → mecanismo → limitación"
            testId="plan-table"
          >
            <DataTable
              label="Tabla selector → decisión → mecanismo → limitación"
              columns={['Selector', 'Decisión', 'Mecanismo', 'Limitación']}
              rows={simulation.plan.selectorTable.map((row) => [
                row.selector ?? '',
                row.decision ?? '',
                row.mechanism ?? '',
                row.limitation ?? '',
              ])}
              wrap
              maxHeight="none"
            />
          </Expander>
        )}
      </div>
    </>
  );
}
