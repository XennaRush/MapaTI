import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useApiClient } from '../../services/api/ApiClientContext.jsx';
import { invalidateDashboard } from '../dashboard/dashboardKeys.js';
import {
  changeTechnicianActive,
  createTechnician,
  getTechnician,
  listTechnicians,
  updateTechnician,
} from '../../services/api/technicians.js';

/**
 * Consultas y mutaciones de Technician, COMPARTIDAS por la administración de
 * técnicos (/technicians) y por el selector de asignación de los incidentes:
 * mismo cliente de API, mismas claves y misma forma de datos. Así, registrar,
 * editar, desactivar o reactivar un técnico refresca también el selector.
 *
 * Claves separadas de Elements, Relationships, Graph, Impact e Incidents.
 */
export const technicianKeys = Object.freeze({
  all: ['technicians'],
  lists: ['technicians', 'list'],
  list: (params) => ['technicians', 'list', params],
  detail: (id) => ['technicians', 'detail', id],
});

/** Prefijo de las claves de incidentes: muestran el nombre y el estado de su técnico. */
const INCIDENTS_KEY = ['incidents'];

/**
 * GET /api/technicians. `select` permite que un consumidor se quede con una
 * parte de los datos sin cambiar la clave ni la caché (lo usa el selector de
 * incidentes para no recibir el email).
 */
export function useTechnicianList(params, { enabled = true, select } = {}) {
  const client = useApiClient();
  return useQuery({
    queryKey: technicianKeys.list(params),
    queryFn: ({ signal }) => listTechnicians(client, params, { signal }),
    placeholderData: keepPreviousData,
    enabled,
    select,
  });
}

/** Lo que el selector de asignación necesita de un técnico: sin email. */
export function toTechnicianOption(technician) {
  const option = { id: technician.id, name: technician.name };
  if (technician.specialty !== undefined) option.specialty = technician.specialty;
  option.active = technician.active;
  return option;
}

const selectOptions = (data) => ({ items: data.items.map(toTechnicianOption), pagination: data.pagination });

/**
 * Técnicos ACTIVOS para una nueva asignación (6.11): siempre active=true y
 * orden por nombre ascendente. Misma consulta y caché que el listado de la
 * administración con los mismos parámetros; el email no llega al componente.
 */
export function useActiveTechnicianOptions({ page, limit, search }) {
  return useTechnicianList(
    { page, limit, active: true, search: search || null, sortOrder: 'asc' },
    { select: selectOptions },
  );
}

/** GET /api/technicians/:id. */
export function useTechnician(id) {
  const client = useApiClient();
  return useQuery({
    queryKey: technicianKeys.detail(id),
    queryFn: ({ signal }) => getTechnician(client, id, { signal }),
  });
}

/*
 * Mutaciones. Misma política que Elements e Incidents:
 * - Éxito: el técnico devuelto se escribe en la caché del detalle y se
 *   invalidan TODOS los listados de técnicos (también los del selector de
 *   incidentes). Editar, desactivar o reactivar invalida además los
 *   incidentes, que muestran su nombre y su estado.
 * - 404, 409 o escritura ambigua: se invalidan el detalle y los listados
 *   para volver a leerlos. No hay actualizaciones optimistas.
 * - Nunca se reintentan automáticamente.
 */

function refreshAfterUncertainError(queryClient, error, id) {
  if (error?.ambiguous || error?.status === 404 || error?.status === 409) {
    if (id) queryClient.invalidateQueries({ queryKey: technicianKeys.detail(id) });
    queryClient.invalidateQueries({ queryKey: technicianKeys.lists });
    if (error?.ambiguous && id) queryClient.invalidateQueries({ queryKey: INCIDENTS_KEY });
    invalidateDashboard(queryClient);
  }
}

function storeTechnician(queryClient, technician, { incidents }) {
  queryClient.setQueryData(technicianKeys.detail(technician.id), technician);
  queryClient.invalidateQueries({ queryKey: technicianKeys.lists });
  if (incidents) queryClient.invalidateQueries({ queryKey: INCIDENTS_KEY });
  // Conteos del panel (activos, inactivos; nombres en la carga y en recientes).
  invalidateDashboard(queryClient);
}

function useTechnicianMutation(mutationFn, { incidents }) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars) => mutationFn(client, vars),
    onSuccess: (technician) => storeTechnician(queryClient, technician, { incidents }),
    onError: (error, vars) => refreshAfterUncertainError(queryClient, error, vars?.id ?? null),
  });
}

/** POST /api/technicians. Variables: el cuerpo. Un técnico nuevo no tiene incidentes. */
export const useCreateTechnician = () => useTechnicianMutation((client, input) => createTechnician(client, input), { incidents: false });

/** PATCH /api/technicians/:id. Variables: { id, changes }. */
export const useUpdateTechnician = () => useTechnicianMutation((client, { id, changes }) => updateTechnician(client, id, changes), { incidents: true });

/** POST /api/technicians/:id/deactivate | reactivate. Variables: { id, action }. */
export const useChangeTechnicianActive = () => useTechnicianMutation((client, { id, action }) => changeTechnicianActive(client, id, action), { incidents: true });
