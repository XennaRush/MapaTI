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

/*
 * Incident (backend/src/validation/incident.validation.js, api-incidentes.md).
 * contracts.test.js los compara con las constantes del backend.
 */

/** Gravedad (modelo 3.2), de menor a mayor. */
export const INCIDENT_SEVERITIES = Object.freeze(['low', 'medium', 'high', 'critical']);

/** Estado, en el orden del ciclo de vida (6.10): open → in_progress → resolved → closed. */
export const INCIDENT_STATUSES = Object.freeze(['open', 'in_progress', 'resolved', 'closed']);

/** Propiedades editables con PATCH (6.12). El elemento, el estado, las fechas y el técnico, no. */
export const INCIDENT_EDITABLE_FIELDS = Object.freeze(['title', 'description', 'severity']);

/** Campos de orden de GET /api/incidents y su sentido predeterminado en el backend. */
export const INCIDENT_SORT_DEFAULT_ORDER = Object.freeze({
  reportedAt: 'desc',
  updatedAt: 'desc',
  title: 'asc',
  severity: 'desc',
  status: 'asc',
});
export const INCIDENT_SORT_FIELDS = Object.freeze(Object.keys(INCIDENT_SORT_DEFAULT_ORDER));

/** Predeterminados y límites del listado de incidentes. */
export const INCIDENT_LIST_DEFAULTS = Object.freeze({ page: 1, limit: 20, sortBy: 'reportedAt' });
export const INCIDENT_LIST_MAX_LIMIT = 100;
export const INCIDENT_SEARCH_MAX_LENGTH = 100;

/** Listado de técnicos (backend/src/validation/technician.validation.js): orden solo por nombre. */
export const TECHNICIAN_LIST_DEFAULTS = Object.freeze({ page: 1, limit: 20, sortBy: 'name' });
export const TECHNICIAN_SORT_DEFAULT_ORDER = Object.freeze({ name: 'asc' });
export const TECHNICIAN_LIST_MAX_LIMIT = 100;
export const TECHNICIAN_SEARCH_MAX_LENGTH = 100;

/** Campos de registro y de edición (PATCH) de un técnico (modelo v0.3, 3.3 y 6.12). */
export const TECHNICIAN_EDITABLE_FIELDS = Object.freeze(['name', 'specialty', 'email']);

/** Longitud máxima del email (RFC 5321), la que comprueba el backend. */
export const TECHNICIAN_EMAIL_MAX_LENGTH = 254;

/**
 * @typedef {object} Technician Representación de la API (api-tecnicos.md). Sin fechas: el modelo v0.3 no las define.
 * @property {string} id
 * @property {string} name
 * @property {string} [specialty] Se omite si no existe.
 * @property {string} [email] Se omite si no existe. Normalizado (minúsculas). Solo lo muestra la administración de técnicos.
 * @property {boolean} active
 */

/**
 * @typedef {object} Incident Representación de la API (api-incidentes.md).
 * @property {string} id
 * @property {string} title
 * @property {string} [description] Se omite si no existe.
 * @property {'low'|'medium'|'high'|'critical'} severity
 * @property {'open'|'in_progress'|'resolved'|'closed'} status
 * @property {string} reportedAt ISO 8601.
 * @property {string} updatedAt ISO 8601.
 * @property {string|null} resolvedAt null hasta que se resuelve; se conserva al cerrar.
 * @property {{ id: string, name: string, kind: string, status: string } | null} element Elemento de OCCURRED_ON.
 * @property {{ id: string, name: string, active: boolean } | null} technician Técnico de ASSIGNED_TO (sin email).
 */
