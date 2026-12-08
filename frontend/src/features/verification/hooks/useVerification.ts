/**
 * Enlaces React Query con el contrato de verificación.
 *
 * Lanzar una verificación es una mutación explícita; al terminar, la lista de
 * evidencias se relee porque la vigencia (`current`) la decide el backend.
 */

import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import { fetchEvidence, runVerification } from '../api';
import type { EvidenceCollection, EvidenceSummary } from '../types';

const EVIDENCE_KEY = ['verification', 'evidence'] as const;

export const evidenceQueryOptions = () =>
  queryOptions({
    queryKey: EVIDENCE_KEY,
    queryFn: ({ signal }) => fetchEvidence(signal),
    staleTime: 0,
  });

export function useEvidence(): UseQueryResult<EvidenceCollection> {
  return useQuery(evidenceQueryOptions());
}

/** Ejecuta las sondas del laboratorio y guarda evidencia en el backend. */
export function useRunVerification() {
  const client = useQueryClient();
  return useMutation<EvidenceSummary, unknown, void>({
    mutationFn: () => runVerification(),
    onSuccess: () => client.invalidateQueries({ queryKey: EVIDENCE_KEY }),
  });
}
