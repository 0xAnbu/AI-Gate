import { useQuery } from '@tanstack/react-query';

import {
  fetchDiff,
  fetchDraft,
  fetchRevisions,
  fetchRulesSchema,
  validateRules,
  type Rule,
} from '../api/rules';
import {
  fetchEvidence,
  fetchHelperStatus,
  fetchOperations,
  fetchRecoveries,
} from '../api/enforcement';

/** Claves de las superficies de Reglas y del helper. */
export const rulesKeys = {
  draft: ['rules', 'draft'] as const,
  schema: ['rules', 'schema'] as const,
  revisions: ['rules', 'revisions'] as const,
  diff: (oldRef: string, newRef: string) => ['rules', 'diff', oldRef, newRef] as const,
  validation: (version: number) => ['rules', 'validation', version] as const,
  helper: ['enforcement', 'status'] as const,
  operations: ['enforcement', 'operations'] as const,
  evidence: ['enforcement', 'evidence'] as const,
  recoveries: ['enforcement', 'recoveries'] as const,
};

/** Borrador vigente: versión, base, HEAD y reglas. */
export function useDraft() {
  return useQuery({ queryKey: rulesKeys.draft, queryFn: fetchDraft });
}

/** Vocabulario del editor publicado por el dominio (tipos, acciones, selectores). */
export function useRulesSchema() {
  return useQuery({ queryKey: rulesKeys.schema, queryFn: fetchRulesSchema, staleTime: Infinity });
}

/** Revisiones publicadas, de la más reciente a la más antigua. */
export function useRevisions() {
  return useQuery({ queryKey: rulesKeys.revisions, queryFn: fetchRevisions });
}

/** Diferencia entre dos referencias del almacén. */
export function useDiff(oldRef: string, newRef: string) {
  return useQuery({
    queryKey: rulesKeys.diff(oldRef, newRef),
    queryFn: () => fetchDiff(oldRef, newRef),
    // Sin las dos referencias no hay diferencia que pedir: una consulta con `from` vacío no es un
    // estado de carga, es una petición inválida.
    enabled: oldRef !== '' && newRef !== '',
    retry: false,
  });
}

/** Validación del borrador: es una lectura del dominio, no una mutación. */
export function useValidation(rules: readonly Rule[] | undefined, version: number) {
  return useQuery({
    queryKey: rulesKeys.validation(version),
    queryFn: () => validateRules(rules as readonly Rule[]),
    enabled: rules !== undefined,
    retry: false,
  });
}

/** Estado del helper y de sus comprobaciones previas: no ejecuta nada privilegiado. */
export function useHelperStatus() {
  return useQuery({ queryKey: rulesKeys.helper, queryFn: fetchHelperStatus });
}

/** Operaciones de red registradas y las que quedaron sin resolver. */
export function useOperations() {
  return useQuery({ queryKey: rulesKeys.operations, queryFn: fetchOperations });
}

/** Recuperaciones ya observadas por la consola (lectura del journal, no del helper). */
export function useRecoveries() {
  return useQuery({ queryKey: rulesKeys.recoveries, queryFn: fetchRecoveries });
}

/** Evidencias de conectividad registradas (históricas ≠ vigentes). */
export function useEvidence() {
  return useQuery({ queryKey: rulesKeys.evidence, queryFn: fetchEvidence });
}
