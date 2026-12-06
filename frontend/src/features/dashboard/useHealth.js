import { useQuery } from '@tanstack/react-query';

import { useApiClient } from '../../services/api/ApiClientContext.jsx';
import { getBackendHealth, getNeo4jHealth } from '../../services/api/health.js';

/** Intervalo de actualización de las comprobaciones de salud. */
export const HEALTH_REFETCH_MS = 30000;

const options = { refetchInterval: HEALTH_REFETCH_MS, retry: false, staleTime: 10000 };

/** GET /api/health. Compartida por el panel y la barra superior (misma clave). */
export function useBackendHealth() {
  const client = useApiClient();
  return useQuery({ queryKey: ['health', 'backend'], queryFn: ({ signal }) => getBackendHealth(client, { signal }), ...options });
}

/** GET /api/health/neo4j. Un 503 del backend se devuelve como { connected: false }. */
export function useNeo4jHealth() {
  const client = useApiClient();
  return useQuery({ queryKey: ['health', 'neo4j'], queryFn: ({ signal }) => getNeo4jHealth(client, { signal }), ...options });
}
