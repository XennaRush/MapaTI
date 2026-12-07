import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useApiClient } from '../../services/api/ApiClientContext.jsx';
import { invalidateDashboard } from '../dashboard/dashboardKeys.js';
import { changeElementStatus, createElement, getElement, listElements, updateElement } from '../../services/api/elements.js';

export const elementKeys = Object.freeze({
  all: ['elements'],
  lists: ['elements', 'list'],
  list: (params) => ['elements', 'list', params],
  detail: (id) => ['elements', 'detail', id],
});

/** Prefijo de las claves de relaciones (relationshipKeys.all; aquí para no crear un import circular). */
const RELATIONSHIPS_KEY = ['relationships'];
/** Prefijo de las claves de incidentes (incidentKeys.all): muestran el nombre, el tipo y el estado de su elemento. */
const INCIDENTS_KEY = ['incidents'];

/**
 * GET /api/elements. Mientras llega una página nueva se conserva la anterior
 * (placeholderData) para que la tabla no parpadee al paginar o filtrar.
 */
export function useElementList(params) {
  const client = useApiClient();
  return useQuery({
    queryKey: elementKeys.list(params),
    queryFn: ({ signal }) => listElements(client, params, { signal }),
    placeholderData: keepPreviousData,
  });
}

/** GET /api/elements/:id. `enabled: false` no consulta (p. ej. si el dato ya se conoce por otra vía). */
export function useElement(id, { enabled = true } = {}) {
  const client = useApiClient();
  return useQuery({
    queryKey: elementKeys.detail(id),
    queryFn: ({ signal }) => getElement(client, id, { signal }),
    enabled,
  });
}

/*
 * Mutaciones. Política de caché común:
 * - Éxito: el elemento devuelto por el backend se escribe en la caché del
 *   detalle (sin otra petición) y se invalidan TODOS los listados, porque el
 *   cambio puede alterar filtros, orden, totales y páginas, y los listados de
 *   relaciones, que muestran el nombre, el tipo y el estado de cada vecino.
 * - 404, 409 o escritura ambigua (sin respuesta): el estado mostrado puede no
 *   ser el real, así que se invalidan el detalle y los listados para volver a
 *   leerlos del backend.
 * Las mutaciones nunca se reintentan automáticamente (valor por defecto de
 * TanStack Query): repetir una escritura es decisión del usuario.
 */

function refreshAfterUncertainError(queryClient, error, id) {
  if (error?.ambiguous || error?.status === 404 || error?.status === 409) {
    if (id) queryClient.invalidateQueries({ queryKey: elementKeys.detail(id) });
    queryClient.invalidateQueries({ queryKey: elementKeys.lists });
    invalidateDashboard(queryClient);
  }
}

function storeElement(queryClient, element) {
  queryClient.setQueryData(elementKeys.detail(element.id), element);
  queryClient.invalidateQueries({ queryKey: elementKeys.lists });
  // Los listados de relaciones de otros elementos y los incidentes muestran su nombre, tipo y estado.
  queryClient.invalidateQueries({ queryKey: RELATIONSHIPS_KEY });
  queryClient.invalidateQueries({ queryKey: INCIDENTS_KEY });
  // Conteos del panel (total, activos, inactivos, por tipo; nombres en recientes).
  invalidateDashboard(queryClient);
}

/** POST /api/elements. */
export function useCreateElement() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input) => createElement(client, input),
    onSuccess: (element) => storeElement(queryClient, element),
    onError: (error) => refreshAfterUncertainError(queryClient, error, null),
  });
}

/** PATCH /api/elements/:id. Variables: { id, changes }. */
export function useUpdateElement() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, changes }) => updateElement(client, id, changes),
    onSuccess: (element) => storeElement(queryClient, element),
    onError: (error, { id }) => refreshAfterUncertainError(queryClient, error, id),
  });
}

/** POST /api/elements/:id/deactivate | reactivate. Variables: { id, action }. */
export function useChangeElementStatus() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }) => changeElementStatus(client, id, action),
    onSuccess: ({ element }) => storeElement(queryClient, element),
    onError: (error, { id }) => refreshAfterUncertainError(queryClient, error, id),
  });
}
