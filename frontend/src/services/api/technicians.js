import { unexpectedResponse } from './client.js';
import { isPagination } from './elements.js';

/**
 * API de Technician (docs/arquitectura/api-tecnicos.md). Un único módulo para
 * la administración de técnicos (/technicians) y para el selector de
 * asignación de los incidentes: mismas funciones, misma forma de respuesta.
 *
 * - GET /api/technicians: page, limit, active ('true'|'false'), search (SOLO
 *   sobre el nombre), sortBy ('name') y sortOrder.
 * - GET /api/technicians/:id, POST /api/technicians, PATCH /api/technicians/:id.
 * - POST /api/technicians/:id/deactivate | reactivate, sin cuerpo.
 * No hay DELETE (solo baja lógica).
 *
 * El email es un dato de contacto: se conserva aquí porque la administración
 * de técnicos lo muestra y lo edita, pero el módulo de incidentes nunca lo
 * muestra (su selector se queda con id, nombre, especialidad y estado).
 */

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isOptionalText = (value) => value === undefined || typeof value === 'string';

export const TECHNICIAN_STATUS_ACTIONS = Object.freeze(['deactivate', 'reactivate']);

/** Forma de un técnico en la API: id, name, active; specialty y email se omiten si no existen. */
export function isTechnician(value) {
  return isObject(value)
    && typeof value.id === 'string' && value.id !== ''
    && typeof value.name === 'string'
    && isOptionalText(value.specialty)
    && isOptionalText(value.email)
    && typeof value.active === 'boolean';
}

/** Solo las propiedades del contrato (descarta cualquier otra). */
function toTechnician(value) {
  const technician = { id: value.id, name: value.name };
  if (value.specialty !== undefined) technician.specialty = value.specialty;
  if (value.email !== undefined) technician.email = value.email;
  technician.active = value.active;
  return technician;
}

function readTechnician(body) {
  if (!isObject(body) || !isTechnician(body.data)) throw unexpectedResponse();
  return toTechnician(body.data);
}

const path = (id, action) => `/api/technicians/${encodeURIComponent(id)}${action ? `/${action}` : ''}`;

/**
 * GET /api/technicians, ordenado por nombre.
 * @param {{ page: number, limit: number, active?: boolean|null, search?: string|null, sortOrder?: 'asc'|'desc' }} params
 * @returns {Promise<{ items: import('./contracts.js').Technician[], pagination: object }>}
 */
export async function listTechnicians(client, params, { signal } = {}) {
  const body = await client.request('/api/technicians', {
    query: {
      page: params.page,
      limit: params.limit,
      active: typeof params.active === 'boolean' ? String(params.active) : undefined,
      search: params.search ?? undefined,
      sortBy: 'name',
      sortOrder: params.sortOrder ?? 'asc',
    },
    signal,
  });
  if (!isObject(body) || !Array.isArray(body.data) || !body.data.every(isTechnician) || !isPagination(body.pagination)) {
    throw unexpectedResponse();
  }
  return { items: body.data.map(toTechnician), pagination: body.pagination };
}

/** GET /api/technicians/:id. */
export async function getTechnician(client, id, { signal } = {}) {
  return readTechnician(await client.request(path(id), { signal }));
}

/**
 * POST /api/technicians → 201. El backend genera el id y registra el técnico activo.
 * @param {{ name: string, specialty?: string, email?: string }} input
 */
export async function createTechnician(client, input) {
  return readTechnician(await client.request('/api/technicians', { method: 'POST', body: input }));
}

/**
 * PATCH /api/technicians/:id → 200. `changes` solo lleva los campos editados;
 * null en specialty o email elimina la propiedad.
 * @param {{ name?: string, specialty?: string|null, email?: string|null }} changes
 */
export async function updateTechnician(client, id, changes) {
  return readTechnician(await client.request(path(id), { method: 'PATCH', body: changes }));
}

/**
 * POST /api/technicians/:id/deactivate | reactivate, SIN cuerpo → 200 { data }.
 * Sus asignaciones (ASSIGNED_TO) se conservan siempre.
 * @param {'deactivate'|'reactivate'} action
 */
export async function changeTechnicianActive(client, id, action) {
  if (!TECHNICIAN_STATUS_ACTIONS.includes(action)) throw new TypeError(`Acción no válida: ${action}`);
  return readTechnician(await client.request(path(id, action), { method: 'POST' }));
}
