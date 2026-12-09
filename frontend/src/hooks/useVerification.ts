import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchVerificationEvidence, runVerification } from '../api/verification';
import { rulesKeys } from './useRules';

/**
 * Claves de la verificación independiente.
 *
 * `evidence` es la lista del journal y `run` no guarda resultado: la verificación **escribe** una
 * evidencia nueva, así que su efecto se lee del servidor, no de la respuesta que se quedó en el
 * cliente. Así una evidencia histórica no puede parecer vigente por haber quedado cacheada.
 */
export const verificationKeys = {
  evidence: ['verification', 'evidence'] as const,
};

/** Evidencias registradas, con la vigencia que juzga el servidor. */
export function useVerificationEvidence() {
  return useQuery({
    queryKey: verificationKeys.evidence,
    queryFn: () => fetchVerificationEvidence(),
  });
}

/**
 * Ejecuta la verificación ahora (acción explícita del operador).
 *
 * Al terminar se relee el journal y el estado del helper: el veredicto que se pinta viene de la
 * evidencia publicada, nunca de la respuesta optimista de la mutación.
 */
export function useRunVerification() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: runVerification,
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: verificationKeys.evidence }),
        client.invalidateQueries({ queryKey: rulesKeys.helper }),
        client.invalidateQueries({ queryKey: rulesKeys.operations }),
      ]);
    },
  });
}
