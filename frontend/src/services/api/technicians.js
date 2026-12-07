import { unexpectedResponse } from './client.js';
import { isPagination } from './elements.js';

/**
 * Técnicos, solo para elegir a quién asignar un incidente
 * (docs/arquitectura/api-tecnicos.md). La administración de técnicos (alta,
 * desactivación, reactivación) no tiene interfaz: aquí solo se consulta.
 *
 * GET /api/technicians admite page, limit, active ('true'|'false'), search
 * (sobre el nombre), sortBy ('name') y sortOrder. La respuesta incluye el
 * email; esta capa lo DESCARTA: la interfaz no lo necesita y es un dato personal.
 */

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const isTechnician = (value) => isObject(value)
  && typeof value.id === 'string' && value.id !== ''
  && typeof value.name === 'string'
  && (value.specialty === undefined || typeof value.specialty === 'string')
  && typeof value.active === 'boolean';

/** Solo id, nombre, especialidad (si existe) y estado. */
function toTechnicianOption(value) {
  const option = { id: value.id, name: value.name };
  if (value.specialty !== undefined) option.specialty = value.specialty;
  option.active = value.active;
  return option;
}

/**
 * GET /api/technicians.
 * @param {{ page: number, limit: number, active?: boolean, search?: string }} params
 * @returns {Promise<{ items: { id: string, name: string, specialty?: string, active: boolean }[], pagination: object }>}
 */
export async function listTechnicians(client, params, { signal } = {}) {
  const body = await client.request('/api/technicians', {
    query: {
      page: params.page,
      limit: params.limit,
      active: params.active === undefined ? undefined : String(params.active),
      search: params.search,
      sortBy: 'name',
      sortOrder: 'asc',
    },
    signal,
  });
  if (!isObject(body) || !Array.isArray(body.data) || !body.data.every(isTechnician) || !isPagination(body.pagination)) {
    throw unexpectedResponse();
  }
  return { items: body.data.map(toTechnicianOption), pagination: body.pagination };
}
