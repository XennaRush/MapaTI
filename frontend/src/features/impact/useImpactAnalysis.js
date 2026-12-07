import { QueryObserver, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { useApiClient } from '../../services/api/ApiClientContext.jsx';
import { getImpact } from '../../services/api/impact.js';

/**
 * Claves de TanStack Query del análisis de impacto. Separadas de Elements
 * (['elements', …]), Relationships (['relationships', …]) y las vecindades
 * del mapa (['graph', …]): ninguna de esas cachés se toca desde aquí.
 */
export const impactKeys = Object.freeze({
  all: ['impact'],
  detail: (id) => ['impact', id],
});

/**
 * Análisis de impacto de un elemento (o de ninguno: `elementId` null), bajo demanda.
 *
 * - `run(id?)`: ejecuta el análisis (por defecto, del elemento del hook)
 *   SIEMPRE contra el backend (staleTime 0). Si ya hay una ejecución en curso
 *   de ese elemento, se une a ella: nunca hay dos peticiones iguales a la vez.
 *   Sin reintentos automáticos.
 * - `auto: true` (mapa con `impactId` en la URL): al montar o al cambiar de
 *   elemento se usa el resultado en caché si existe y, si no, se pide UNA vez.
 *   El arranque se difiere a una microtarea: el doble montaje de StrictMode
 *   no lanza dos peticiones ni cancela la primera.
 * - Mientras hay elemento, un observador (sin búsqueda automática) mantiene
 *   su consulta en caché. Al desmontar o cambiar de elemento, la consulta
 *   anterior se queda sin observadores y TanStack Query la CANCELA si estaba
 *   en curso (la señal aborta el fetch); su estado vuelve al anterior, así
 *   que una cancelación nunca se muestra como error.
 * - Sin elemento no se crea ninguna consulta.
 *
 * Estado devuelto (siempre del elemento actual; nunca mezcla ejecuciones):
 * - `running`: hay una ejecución en curso.
 * - `failed` / `error`: la ÚLTIMA ejecución falló (aunque quede un resultado anterior en caché).
 * - `data`: resultado de la última ejecución correcta; `ranAt`: cuándo llegó.
 */
export function useImpactAnalysis(elementId, { auto = false } = {}) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const id = elementId ? String(elementId).toLowerCase() : null;

  const optionsFor = useCallback((targetId, staleTime) => ({
    queryKey: impactKeys.detail(targetId),
    queryFn: ({ signal }) => getImpact(client, targetId, { signal }),
    staleTime,
    retry: false,
  }), [client]);

  const subscribe = useCallback((onChange) => queryClient.getQueryCache().subscribe(onChange), [queryClient]);
  const state = useSyncExternalStore(subscribe, () => (id ? queryClient.getQueryState(impactKeys.detail(id)) : undefined));

  useEffect(() => {
    if (!id) return undefined;
    const observer = new QueryObserver(queryClient, { ...optionsFor(id, Infinity), enabled: false });
    const unsubscribe = observer.subscribe(() => {});
    let active = true;
    if (auto) {
      Promise.resolve().then(() => {
        if (active) queryClient.fetchQuery(optionsFor(id, Infinity)).catch(() => {});
      });
    }
    return () => {
      active = false;
      unsubscribe();
    };
  }, [id, auto, queryClient, optionsFor]);

  const run = (targetId = id) => {
    if (!targetId) return Promise.resolve();
    // El error se muestra a través del estado; aquí solo se evita un rechazo sin atender.
    return queryClient.fetchQuery(optionsFor(String(targetId).toLowerCase(), 0)).catch(() => {});
  };

  return {
    elementId: id,
    data: state?.data,
    error: state?.error ?? null,
    running: state?.fetchStatus === 'fetching',
    failed: state?.status === 'error',
    ranAt: state?.dataUpdatedAt ?? 0,
    run,
  };
}
