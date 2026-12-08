import { Card } from '../../components/ui/Card/Card';
import { describeError } from '../../api/errors';
import { EvidenceList } from '../../features/verification/components/EvidenceList/EvidenceList';
import { VerificationPanel } from '../../features/verification/components/VerificationPanel/VerificationPanel';
import { useEvidence, useRunVerification } from '../../features/verification/hooks/useVerification';
import { PageShell } from './PageShell';

/**
 * Vista de verificación: lanzar la verificación independiente y leer la
 * evidencia registrada, separando lo vigente de lo histórico.
 *
 * El veredicto (bloqueo verificado, excepción verificada, inconcluso) lo declara
 * el backend; un `201` no se interpreta como «la política funciona».
 */
export function VerificationPage() {
  const evidence = useEvidence();
  const run = useRunVerification();

  return (
    <PageShell
      eyebrow="Verificación"
      title="Evidencia de bloqueo"
      description="La verificación ejecuta las sondas del laboratorio y guarda evidencia. Su veredicto distingue bloqueo verificado, excepción verificada e inconcluso."
    >
      <Card
        title="Verificación independiente"
        subtitle="POST /api/v1/verification · acto explícito, sin mutaciones de política"
      >
        <VerificationPanel
          onRun={() => run.mutate()}
          running={run.isPending}
          error={run.error ? describeError(run.error) : null}
          evidence={run.data ?? null}
        />
      </Card>

      <Card
        title="Evidencias registradas"
        subtitle="GET /api/v1/verification/evidence · vigencia declarada por el backend"
      >
        <EvidenceList
          collection={evidence.data ?? null}
          loading={evidence.isPending}
          error={evidence.error ? describeError(evidence.error) : null}
          onRetry={() => void evidence.refetch()}
        />
      </Card>
    </PageShell>
  );
}
