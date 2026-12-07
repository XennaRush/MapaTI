import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useApiClient } from '../../services/api/ApiClientContext.jsx';
import {
  assignTechnician,
  createIncident,
  deleteIncident,
  getIncident,
  listIncidents,
  transitionIncident,
  unassignTechnician,
  updateIncident,
} from '../../services/api/incidents.js';
import { listTechnicians } from '../../services/api/technicians.js';

/**
 * Claves de TanStack Query de incidentes y técnicos. Separadas de Elements
 * (['elements', …]), Relationships (['relationships', …]), las vecindades del
 * mapa (['graph', …]) y el análisis de impacto (['impact', …]).
 */
export const incidentKeys = Object.freeze({
  all: ['incidents'],
  lists: ['incidents', 'list'],
  list: (params) => ['incidents', 'list', params],
  detail: (id) => ['incidents', 'detail', id],
});

export const technicianKeys = Object.freeze({
  all: ['technicians'],
  options: (params) => ['technicians', 'options', params],
});

/** GET /api/incidents. Conserva la página anterior mientras llega la nueva (sin parpadeo). */
export function useIncidentList(params) {
  const client = useApiClient();
  return useQuery({
    queryKey: incidentKeys.list(params),
    queryFn: ({ signal }) => listIncidents(client, params, { signal }),
    placeholderData: keepPreviousData,
  });
}

/** GET /api/incidents/:id. */
export function useIncident(id) {
  const client = useApiClient();
  return useQuery({
    queryKey: incidentKeys.detail(id),
    queryFn: ({ signal }) => getIncident(client, id, { signal }),
  });
}

/** GET /api/technicians para el selector de asignación (solo activos; sin email). */
export function useTechnicianOptions(params, { enabled = true } = {}) {
  const client = useApiClient();
  return useQuery({
    queryKey: technicianKeys.options(params),
    queryFn: ({ signal }) => listTechnicians(client, params, { signal }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/*
 * Mutaciones. Política común (la misma que Elements):
 * - Éxito: el incidente devuelto se escribe en la caché del detalle (sin otra
 *   petición) y se invalidan todos los listados de incidentes (filtros,
 *   orden, totales y páginas pueden cambiar).
 * - 404, 409 o escritura ambigua (sin respuesta): el estado mostrado puede
 *   no ser el real, así que se invalidan el detalle y los listados para
 *   volver a leerlos. No hay actualizaciones optimistas: el backend decide.
 * - Nunca se reintentan automáticamente (valor por defecto de las mutaciones).
 */

function refreshAfterUncertainError(queryClient, error, id) {
  if (error?.ambiguous || error?.status === 404 || error?.status === 409) {
    if (id) queryClient.invalidateQueries({ queryKey: incidentKeys.detail(id) });
    queryClient.invalidateQueries({ queryKey: incidentKeys.lists });
  }
}

function storeIncident(queryClient, incident) {
  queryClient.setQueryData(incidentKeys.detail(incident.id), incident);
  queryClient.invalidateQueries({ queryKey: incidentKeys.lists });
}

function useIncidentMutation(mutationFn, { onSuccess } = {}) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars) => mutationFn(client, vars),
    onSuccess: onSuccess ? (data, vars) => onSuccess(queryClient, data, vars) : (incident) => storeIncident(queryClient, incident),
    onError: (error, vars) => refreshAfterUncertainError(queryClient, error, vars?.id ?? null),
  });
}

/** POST /api/incidents. Variables: el cuerpo. */
export const useCreateIncident = () => useIncidentMutation((client, input) => createIncident(client, input));

/** PATCH /api/incidents/:id. Variables: { id, changes }. */
export const useUpdateIncident = () => useIncidentMutation((client, { id, changes }) => updateIncident(client, id, changes));

/** POST /api/incidents/:id/{start|resolve|close}. Variables: { id, action }. */
export const useIncidentTransition = () => useIncidentMutation((client, { id, action }) => transitionIncident(client, id, action));

/** PUT /api/incidents/:id/technician. Variables: { id, technicianId }. */
export const useAssignTechnician = () => useIncidentMutation((client, { id, technicianId }) => assignTechnician(client, id, technicianId));

/** DELETE /api/incidents/:id/technician. Variables: { id }. */
export const useUnassignTechnician = () => useIncidentMutation((client, { id }) => unassignTechnician(client, id));

/**
 * DELETE /api/incidents/:id. Variables: { id }. Al confirmarse, el detalle
 * se marca como obsoleto SIN volver a pedirlo (la página que lo muestra va a
 * salir): si se vuelve a abrir, se consulta y el backend responde 404. Los
 * listados se invalidan.
 */
export const useDeleteIncident = () => useIncidentMutation((client, { id }) => deleteIncident(client, id), {
  onSuccess: (queryClient, _data, { id }) => {
    queryClient.invalidateQueries({ queryKey: incidentKeys.detail(id), exact: true, refetchType: 'none' });
    queryClient.invalidateQueries({ queryKey: incidentKeys.lists });
  },
});
