import { unexpectedResponse } from './client.js';
import { isPagination } from './elements.js';

/**
 * Endpoints de Incident (docs/arquitectura/api-incidentes.md, rutas en
 * backend/src/routes/incidents.routes.js):
 *
 * - GET    /api/incidents               listado con filtros, orden y paginación
 * - POST   /api/incidents               { title, severity, elementId, description? } → 201
 * - GET    /api/incidents/:id
 * - PATCH  /api/incidents/:id           { title?, description?, severity? }
 * - DELETE /api/incidents/:id           solo open → 204
 * - POST   /api/incidents/:id/start | resolve | close   sin cuerpo
 * - PUT    /api/incidents/:id/technician                { technicianId } (asigna o reasigna)
 * - DELETE /api/incidents/:id/technician                sin cuerpo (desasigna)
 *
 * Toda respuesta 2xx se comprueba contra el contrato: una forma distinta es
 * un error (unexpectedResponse), nunca datos. Las escrituras usan el tiempo
 * máximo de escritura del cliente y nunca se reintentan aquí.
 */

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string';

const isElementSummary = (value) => isObject(value)
  && isText(value.id) && isText(value.name) && isText(value.kind) && isText(value.status);

const isTechnicianSummary = (value) => isObject(value)
  && isText(value.id) && isText(value.name) && typeof value.active === 'boolean';

/**
 * Incidente con su elemento y su técnico. `element` es obligatorio en el
 * modelo (OCCURRED_ON exactamente una), pero se admite null para no ocultar
 * un listado entero por un incidente con la relación dañada (auditorías 9.3):
 * la interfaz lo muestra como «sin elemento». severity y status se exigen
 * como texto; un valor fuera del catálogo se muestra tal cual y no ofrece acciones.
 */
function isIncident(value) {
  return isObject(value)
    && isText(value.id) && value.id !== ''
    && isText(value.title)
    && (value.description === undefined || isText(value.description))
    && isText(value.severity)
    && isText(value.status)
    && isText(value.reportedAt)
    && isText(value.updatedAt)
    && (value.resolvedAt === null || isText(value.resolvedAt))
    && (value.element === null || isElementSummary(value.element))
    && (value.technician === null || isTechnicianSummary(value.technician));
}

/** Copia solo las propiedades del contrato (el técnico, sin datos personales). */
function toIncident(value) {
  const incident = { id: value.id, title: value.title };
  if (value.description !== undefined) incident.description = value.description;
  Object.assign(incident, {
    severity: value.severity,
    status: value.status,
    reportedAt: value.reportedAt,
    updatedAt: value.updatedAt,
    resolvedAt: value.resolvedAt,
    element: value.element && { id: value.element.id, name: value.element.name, kind: value.element.kind, status: value.element.status },
    technician: value.technician && { id: value.technician.id, name: value.technician.name, active: value.technician.active },
  });
  return incident;
}

function readIncident(body) {
  if (!isObject(body) || !isIncident(body.data)) throw unexpectedResponse();
  return toIncident(body.data);
}

const path = (id, suffix = '') => `/api/incidents/${encodeURIComponent(id)}${suffix}`;

/** Transiciones del ciclo de vida (6.10) y la ruta de cada una. */
export const INCIDENT_TRANSITION_ACTIONS = Object.freeze(['start', 'resolve', 'close']);

/**
 * GET /api/incidents.
 * @param {{ page: number, limit: number, status: string|null, severity: string|null,
 *           elementId: string|null, search: string|null, sortBy: string, sortOrder: string }} params
 * @returns {Promise<{ items: import('./contracts.js').Incident[], pagination: import('./contracts.js').Pagination }>}
 */
export async function listIncidents(client, params, { signal } = {}) {
  const body = await client.request('/api/incidents', {
    query: {
      page: params.page,
      limit: params.limit,
      status: params.status,
      severity: params.severity,
      elementId: params.elementId,
      search: params.search,
      sortBy: params.sortBy,
      sortOrder: params.sortOrder,
    },
    signal,
  });
  if (!isObject(body) || !Array.isArray(body.data) || !body.data.every(isIncident) || !isPagination(body.pagination)) {
    throw unexpectedResponse();
  }
  return { items: body.data.map(toIncident), pagination: body.pagination };
}

/** GET /api/incidents/:id. */
export async function getIncident(client, id, { signal } = {}) {
  return readIncident(await client.request(path(id), { signal }));
}

/**
 * POST /api/incidents → 201 con el incidente creado. El backend genera id,
 * status ('open'), reportedAt, updatedAt y resolvedAt (null).
 * @param {{ title: string, severity: string, elementId: string, description?: string }} input
 */
export async function createIncident(client, input) {
  return readIncident(await client.request('/api/incidents', { method: 'POST', body: input }));
}

/**
 * PATCH /api/incidents/:id. `changes` solo contiene campos editados; null en
 * description elimina la propiedad.
 * @param {{ title?: string, severity?: string, description?: string|null }} changes
 */
export async function updateIncident(client, id, changes) {
  return readIncident(await client.request(path(id), { method: 'PATCH', body: changes }));
}

/**
 * POST /api/incidents/:id/start | resolve | close, SIN cuerpo.
 * @param {'start'|'resolve'|'close'} action
 */
export async function transitionIncident(client, id, action) {
  if (!INCIDENT_TRANSITION_ACTIONS.includes(action)) throw new TypeError(`Transición no válida: ${action}`);
  return readIncident(await client.request(path(id, `/${action}`), { method: 'POST' }));
}

/** DELETE /api/incidents/:id → 204 (solo incidentes open). */
export async function deleteIncident(client, id) {
  await client.request(path(id), { method: 'DELETE' });
  return null;
}

/** PUT /api/incidents/:id/technician { technicianId }: asigna o reasigna en una sola operación. */
export async function assignTechnician(client, id, technicianId) {
  return readIncident(await client.request(path(id, '/technician'), { method: 'PUT', body: { technicianId } }));
}

/** DELETE /api/incidents/:id/technician, sin cuerpo. */
export async function unassignTechnician(client, id) {
  return readIncident(await client.request(path(id, '/technician'), { method: 'DELETE' }));
}
