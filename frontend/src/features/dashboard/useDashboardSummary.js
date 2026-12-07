import { useQuery } from '@tanstack/react-query';

import { useApiClient } from '../../services/api/ApiClientContext.jsx';
import { getDashboardSummary } from '../../services/api/dashboard.js';
import { dashboardKeys } from './dashboardKeys.js';

/**
 * GET /api/dashboard/summary. Sin sondeo periódico: el resumen se vuelve a
 * pedir al abrir el panel si está obsoleto (staleTime global, 30 s), tras las
 * escrituras de Elements, Incidents y Technicians (invalidateDashboard) y con
 * el botón «Actualizar». Los reintentos de lectura siguen la política global.
 */
export function useDashboardSummary() {
  const client = useApiClient();
  return useQuery({
    queryKey: dashboardKeys.summary,
    queryFn: ({ signal }) => getDashboardSummary(client, { signal }),
  });
}
