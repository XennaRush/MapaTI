import { unexpectedResponse } from './client.js';

/**
 * Endpoints de Element usados por el frontend: listado, detalle, alta, edición,
 * desactivación y reactivación (no existe eliminación física).
 * Comprueban la forma de la respuesta: una respuesta 2xx distinta de la
 * documentada es un error, no datos.
 */

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Objeto `pagination` común a los listados (elements, incidents, technicians). */
export function isPagination(value) {
  return isObject(value)
    && ['page', 'limit', 'total', 'totalPages'].every((k) => Number.isSafeInteger(value[k]) && value[k] >= 0)
    && typeof value.hasNextPage === 'boolean'
    && typeof value.hasPreviousPage === 'boolean';
}

function isElement(value) {
  return isObject(value) && typeof value.id === 'string' && typeof value.name === 'string'
    && typeof value.kind === 'string' && typeof value.status === 'string';
}

/**
 * GET /api/elements.
 * @param {{ request: Function }} client
 * @param {import('./contracts.js').ElementListParams} params
 * @returns {Promise<{ items: import('./contracts.js').Element[], pagination: import('./contracts.js').Pagination }>}
 */
export async function listElements(client, params, { signal } = {}) {
  const body = await client.request('/api/elements', {
    query: {
      page: params.page,
      limit: params.limit,
      kind: params.kind,
      status: params.status,
      search: params.search,
      sortBy: params.sortBy,
      sortOrder: params.sortOrder,
    },
    signal,
  });
  if (!isObject(body) || !Array.isArray(body.data) || !body.data.every(isElement) || !isPagination(body.pagination)) {
    throw unexpectedResponse();
  }
  return { items: body.data, pagination: body.pagination };
}

/**
 * GET /api/elements/:id.
 * @returns {Promise<import('./contracts.js').Element>}
 */
export async function getElement(client, id, { signal } = {}) {
  return readElement(await client.request(`/api/elements/${encodeURIComponent(id)}`, { signal }));
}

/** Advertencia de desactivar o reactivar: { code, message, ... } (api-elementos.md). */
function isWarning(value) {
  return isObject(value) && typeof value.code === 'string' && typeof value.message === 'string';
}

function readElement(body) {
  if (!isObject(body) || !isElement(body.data)) throw unexpectedResponse();
  return body.data;
}

/**
 * POST /api/elements → 201 con el elemento creado. El backend genera id,
 * status ('active'), createdAt y updatedAt.
 * @param {{ name: string, kind: string, description?: string, location?: string }} input
 * @returns {Promise<import('./contracts.js').Element>}
 */
export async function createElement(client, input) {
  return readElement(await client.request('/api/elements', { method: 'POST', body: input }));
}

/**
 * PATCH /api/elements/:id → 200 con el elemento actualizado. `changes` solo
 * contiene los campos editados; null en description o location elimina la propiedad.
 * @param {{ name?: string, kind?: string, description?: string|null, location?: string|null }} changes
 * @returns {Promise<import('./contracts.js').Element>}
 */
export async function updateElement(client, id, changes) {
  return readElement(await client.request(`/api/elements/${encodeURIComponent(id)}`, { method: 'PATCH', body: changes }));
}

/**
 * POST /api/elements/:id/deactivate | reactivate, SIN cuerpo (el backend
 * solo admite ninguno o {}). → 200 { data, warnings }.
 * @param {'deactivate'|'reactivate'} action
 * @returns {Promise<{ element: import('./contracts.js').Element, warnings: { code: string, message: string }[] }>}
 */
export async function changeElementStatus(client, id, action) {
  if (action !== 'deactivate' && action !== 'reactivate') throw new TypeError(`Acción no válida: ${action}`);
  const body = await client.request(`/api/elements/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
  const element = readElement(body);
  if (!Array.isArray(body.warnings) || !body.warnings.every(isWarning)) throw unexpectedResponse();
  return { element, warnings: body.warnings };
}
