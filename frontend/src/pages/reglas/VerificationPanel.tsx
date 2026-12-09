import { useState } from 'react';

import type { Operation } from '../../api/enforcement';
import type { EvidenceEntry } from '../../api/verification';
import { Badge } from '../../components/ui/Badge/Badge';
import { Button } from '../../components/ui/Button/Button';
import { Callout } from '../../components/ui/Callout/Callout';
import { DataTable } from '../../components/ui/DataTable/DataTable';
import { rowCells } from '../../components/ui/DataTable/rowCells';
import { Expander } from '../../components/ui/Expander/Expander';
import { KeyValue } from '../../components/ui/KeyValue/KeyValue';
import { Panel } from '../../components/ui/Panel/Panel';
import { SectionTitle } from '../../components/ui/SectionTitle/SectionTitle';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/States/States';
import { useOperations } from '../../hooks/useRules';
import { useExecutionContext } from '../../hooks/useSystem';
import { useRunVerification, useVerificationEvidence } from '../../hooks/useVerification';
import { codeOf, messageOf } from '../../presentation/errorText';
import {
  contextRows,
  currencyOf,
  operationOf,
  operationText,
  stabilityOf,
  uncertaintyOf,
  verdictRows,
} from '../../presentation/verification';
import styles from './VerificationPanel.module.css';

/**
 * Verificación independiente de conectividad (`rules._evidence_panel` del baseline).
 *
 * El veredicto es del backend, con su evidencia y su motivo: la consola no lo deduce de un 2xx, ni
 * de que la sonda «terminara bien», ni de que la revisión efectiva sea la esperada. Cada fila
 * separa tres hechos que no son el mismo: la **decisión de política** del motor para el intento
 * fijo, la **regla instalada** (si su id está en el plan) y lo **verificado por la sonda** —un
 * bloqueo o una excepción—. Lo que falte para acreditarlo se publica como motivo, y si el backend
 * no puede acreditar nada se dice con todas las letras.
 *
 * Las evidencias se identifican por su `event_id` y la vigencia la juzga el servidor: una evidencia
 * histórica se pinta como histórica aunque sea la más reciente de la lista.
 */
export function VerificationPanel() {
  const evidence = useVerificationEvidence();
  const operations = useOperations();
  const execution = useExecutionContext();
  const run = useRunVerification();
  const [selected, setSelected] = useState<string | null>(null);

  const entries = evidence.data?.evidences ?? [];
  const current: EvidenceEntry | undefined =
    entries.find((entry) => entry.evidence.id === selected) ?? entries[0];

  return (
    <Panel
      title="Verificación de conectividad"
      subtitle="Sondas fijas: agente, hijo y control externo"
      testId="panel-side-verify"
      tourId="apply-verify-panel"
    >
      <div className={styles.actions}>
        <Button
          icon="networkCheck"
          variant="primary"
          block
          disabled={run.isPending}
          title="Sondea el destino bloqueado y la excepción desde el namespace del agente. No cambia el filtro."
          testId="vf-run"
          tourId="apply-verify-button"
          onClick={() => run.mutate()}
        >
          {run.isPending ? 'Verificando…' : 'Verificar conectividad'}
        </Button>
      </div>

      {run.isError ? (
        <ErrorState
          title="No se pudo verificar ahora"
          detail={messageOf(run.error)}
          code={codeOf(run.error)}
        />
      ) : null}

      {evidence.isError ? (
        <ErrorState
          title="No se pudo leer el registro de verificaciones"
          detail={messageOf(evidence.error)}
          code={codeOf(evidence.error)}
        />
      ) : evidence.data === undefined ? (
        <LoadingState label="Leyendo las verificaciones registradas…" />
      ) : current === undefined ? (
        <EmptyState title="Sin verificaciones. Haz una línea base antes de aplicar." />
      ) : (
        <EvidenceDetail
          entries={entries}
          entry={current}
          onSelect={setSelected}
          operations={operations.data?.operations ?? []}
          executionPid={execution.data?.record?.pid ?? null}
          executionStatus={execution.data?.status ?? null}
        />
      )}

      {/*
        La evidencia en crudo existe siempre: con una verificación registrada enseña su JSON y, sin
        ninguna, declara que no hay nada. El anclaje del tutorial (`apply-verify-evidence`) es por
        tanto un elemento real en todos los estados del panel, no uno que aparece a veces.
      */}
      <Expander
        summary="Evidencia completa (JSON)"
        testId="verify-evidence-json"
        tourId="apply-verify-evidence"
      >
        {current === undefined ? (
          <p className={styles.caption}>Sin verificaciones registradas todavía.</p>
        ) : (
          <pre className={styles.json}>{JSON.stringify(current.evidence, null, 2)}</pre>
        )}
      </Expander>
    </Panel>
  );
}

interface EvidenceDetailProps {
  readonly entries: readonly EvidenceEntry[];
  readonly entry: EvidenceEntry;
  readonly onSelect: (id: string) => void;
  readonly operations: readonly Operation[];
  readonly executionPid: number | null;
  readonly executionStatus: string | null;
}

function EvidenceDetail({
  entries,
  entry,
  onSelect,
  operations,
  executionPid,
  executionStatus,
}: EvidenceDetailProps) {
  const evidence = entry.evidence;
  const currency = currencyOf(entry.current);
  const stability = stabilityOf(evidence.stable);
  const uncertainty = uncertaintyOf(evidence);
  const operation = operationOf(evidence, operations);
  const selectedIndex = entries.findIndex((item) => item.evidence.id === evidence.id);
  const verdicts = verdictRows(evidence);

  return (
    <>
      <KeyValue
        testId="verify-evidence-head"
        rows={[
          { label: 'Evidencia (event_id)', value: <code>{evidence.id}</code> },
          { label: 'Registrada', value: evidence.createdAt },
          {
            label: 'Vigencia',
            value: (
              <Badge tone={currency.tone} dot={false}>
                {currency.text}
              </Badge>
            ),
          },
          {
            label: 'Estable durante la sonda',
            value: (
              <Badge tone={stability.tone} dot={false}>
                {stability.text}
              </Badge>
            ),
          },
          {
            label: 'Correlación con la operación',
            value: operationText(operation),
          },
          {
            label: 'Correlación con la ejecución',
            value:
              executionPid === null || evidence.process.pid === null
                ? 'sin contexto de ejecución que comparar'
                : executionPid === evidence.process.pid
                  ? `mismo proceso observado (pid ${executionPid} · ${executionStatus ?? 'sin estado'})`
                  : `el proceso sondeado (pid ${evidence.process.pid}) no es el del contexto actual (pid ${executionPid})`,
          },
        ]}
      />

      {uncertainty === null ? null : (
        <Callout tone="warn" title="Incertidumbre declarada" role="status">
          {uncertainty}
        </Callout>
      )}

      <SectionTitle>Veredictos publicados</SectionTitle>
      <DataTable
        columns={[
          'Clase',
          'Destino',
          'Decisión de política',
          'Regla instalada',
          'Veredicto',
          'Falta',
        ]}
        label="Veredictos de la verificación"
        maxHeight="none"
        testId="verify-verdicts"
        wrap
        rows={verdicts.map((row) => {
          const cells = rowCells(
            row.kindLabel,
            row.target,
            row.decision,
            row.installedRule,
            <Badge tone={row.tone} dot={false}>
              {row.verdict}
            </Badge>,
            row.missing === '' ? '—' : row.missing,
          );
          return cells;
        })}
      />

      <SectionTitle>Contexto que acompaña al veredicto</SectionTitle>
      <KeyValue
        testId="verify-context"
        rows={contextRows(evidence).map((row) => ({ label: row.label, value: row.value }))}
      />

      <SectionTitle>Sondas y contadores</SectionTitle>
      <DataTable
        columns={['Quién', 'Puerto', 'Resultado', 'HTTP', 'ms']}
        label="Sondas de la verificación"
        maxHeight="none"
        testId="verify-probes"
        rows={evidence.probes.map((probe) =>
          rowCells(
            probe.who === 'agent' ? 'Agente' : probe.who === 'child' ? 'Hijo' : 'Externo',
            probe.port,
            <Badge tone={probe.ok ? 'ok' : 'fail'} dot={false}>
              {probe.outcome}
            </Badge>,
            probe.httpStatus === null ? '—' : String(probe.httpStatus),
            probe.elapsedMs === null ? '—' : String(probe.elapsedMs),
          ),
        )}
      />
      {Object.keys(evidence.counterDelta).length === 0 ? (
        <p className={styles.caption}>Sin contadores AIGate (no hay tabla propia instalada)</p>
      ) : (
        <DataTable
          columns={['Regla', 'Antes', 'Después', 'Δ paquetes']}
          label="Contadores de la regla durante la sonda"
          maxHeight="none"
          testId="verify-counters"
          rows={Object.entries(evidence.counterDelta).map(([rule, delta]) =>
            rowCells(
              rule,
              String(evidence.countersBefore[rule] ?? 0),
              String(evidence.countersAfter[rule] ?? 0),
              String(delta),
            ),
          )}
        />
      )}

      <SectionTitle>Evidencias registradas</SectionTitle>
      <DataTable
        columns={['Evidencia (event_id)', 'Registrada', 'Revisión efectiva', 'Vigencia', '']}
        label="Evidencias registradas"
        maxHeight="none"
        selectedIndex={selectedIndex === -1 ? null : selectedIndex}
        testId="verify-history"
        rows={entries.map((item) =>
          rowCells(
            <code>{item.evidence.id}</code>,
            item.evidence.createdAt,
            item.evidence.effective?.revision ?? 'ninguna',
            <Badge tone={currencyOf(item.current).tone} dot={false}>
              {item.current ? 'vigente' : 'histórica'}
            </Badge>,
            item.evidence.id === evidence.id ? (
              'seleccionada'
            ) : (
              <Button
                variant="tertiary"
                testId={`vf-select-${item.evidence.id}`}
                onClick={() => onSelect(item.evidence.id)}
              >
                Ver
              </Button>
            ),
          ),
        )}
      />
    </>
  );
}
