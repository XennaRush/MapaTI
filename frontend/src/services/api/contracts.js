/**
 * Contratos de la API consumidos por el frontend. El backend es la autoridad:
 * estos valores reproducen backend/src/validation/element.validation.js y
 * docs/arquitectura/api-elementos.md. Una prueba (contracts.test.js) los
 * compara con las constantes del backend para detectar divergencias.
 */

/** Catálogo de `kind` (modelo v0.3, 3.1). */
export const ELEMENT_KINDS = Object.freeze([
  'server', 'router', 'switch', 'computer', 'database', 'application',
  'service', 'firewall', 'access_point', 'storage', 'other',
]);

export const ELEMENT_STATUSES = Object.freeze(['active', 'inactive']);

/** Propiedades que el usuario puede asignar al crear o editar (backend: ELEMENT_EDITABLE_FIELDS, modelo 6.12). */
export const ELEMENT_EDITABLE_FIELDS = Object.freeze(['name', 'kind', 'description', 'location']);

/** Campos de orden de GET /api/elements y su sentido predeterminado en el backend. */
export const ELEMENT_SORT_DEFAULT_ORDER = Object.freeze({
  name: 'asc',
  kind: 'asc',
  status: 'asc',
  createdAt: 'desc',
  updatedAt: 'desc',
});
export const ELEMENT_SORT_FIELDS = Object.freeze(Object.keys(ELEMENT_SORT_DEFAULT_ORDER));
export const SORT_ORDERS = Object.freeze(['asc', 'desc']);

/** Predeterminados y límites del listado (backend: LIST_DEFAULTS, LIST_MAX_LIMIT, SEARCH_MAX_LENGTH). */
export const ELEMENT_LIST_DEFAULTS = Object.freeze({ page: 1, limit: 20, sortBy: 'createdAt' });
export const LIST_MAX_LIMIT = 100;
export const SEARCH_MAX_LENGTH = 100;

/**
 * @typedef {object} Element
 * @property {string} id UUID v4 en minúsculas.
 * @property {string} name
 * @property {string} kind Uno de ELEMENT_KINDS.
 * @property {'active'|'inactive'} status
 * @property {string} [description] Se omite si no existe.
 * @property {string} [location] Se omite si no existe.
 * @property {string} createdAt ISO 8601 (nueve decimales).
 * @property {string} updatedAt ISO 8601.
 */

/**
 * @typedef {object} Pagination
 * @property {number} page
 * @property {number} limit
 * @property {number} total
 * @property {number} totalPages 0 si no hay resultados.
 * @property {boolean} hasNextPage
 * @property {boolean} hasPreviousPage
 */

/**
 * @typedef {object} ElementListParams Parámetros ya validados de GET /api/elements.
 * @property {number} page
 * @property {number} limit
 * @property {string|null} kind
 * @property {string|null} status
 * @property {string|null} search
 * @property {string} sortBy
 * @property {'asc'|'desc'} sortOrder
 */
