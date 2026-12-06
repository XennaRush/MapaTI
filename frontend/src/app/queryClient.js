import { QueryClient } from '@tanstack/react-query';

import { API_ERROR_KINDS } from '../services/api/client.js';

/**
 * Política de reintentos: solo un reintento, y solo para errores que pueden
 * ser transitorios (red, tiempo agotado, 5xx). Un 4xx no se reintenta: la
 * misma petición daría el mismo resultado.
 */
export function shouldRetry(failureCount, error) {
  if (failureCount >= 1) return false;
  if (error?.kind === API_ERROR_KINDS.NETWORK || error?.kind === API_ERROR_KINDS.TIMEOUT) return true;
  return error?.kind === API_ERROR_KINDS.HTTP && error.status >= 500;
}

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: shouldRetry,
        staleTime: 30000,
        refetchOnWindowFocus: false,
      },
    },
  });
}
