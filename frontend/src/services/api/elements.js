import { unexpectedResponse } from './client.js';

/**
 * Endpoints de Element usados por el frontend (solo lecturas en esta etapa).
 * Comprueban la forma de la respuesta: una respuesta 2xx distinta de la
 * documentada es un error, no datos.
 */

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function isPagination(value) {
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
  const body = await client.request(`/api/elements/${encodeURIComponent(id)}`, { signal });
  if (!isObject(body) || !isElement(body.data)) throw unexpectedResponse();
  return body.data;
}
