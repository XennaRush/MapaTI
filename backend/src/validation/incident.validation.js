import { ValidationError } from '../errors/http-errors.js';
import { isPlainObject, isUuid, SORT_ORDERS } from './element.validation.js';
import { checkSkip, createQueryReader, readPagination } from './list-query.js';

/**
 * Validación local de las peticiones sobre Incident (modelo v0.3, secciones 3,
 * 3.2, 6.8, 6.10, 6.11 y 6.12). Funciones puras: no acceden a Neo4j. Se ejecutan
 * antes de ocupar la cola de escritura.
 */

/** Valores permitidos de `severity` (3.2). */
export const INCIDENT_SEVERITIES = Object.freeze(['low', 'medium', 'high', 'critical']);

/** Valores permitidos de `status` (3.2), en el orden del ciclo de vida (6.10). */
export const INCIDENT_STATUSES = Object.freeze(['open', 'in_progress', 'resolved', 'closed']);

/** Campos por los que se puede ordenar el listado y su sentido predeterminado. */
export const INCIDENT_SORT_DEFAULT_ORDER = Object.freeze({
  reportedAt: 'desc',
  updatedAt: 'desc',
  title: 'asc',
  severity: 'desc',
  status: 'asc',
});
export const INCIDENT_SORT_FIELDS = Object.freeze(Object.keys(INCIDENT_SORT_DEFAULT_ORDER));

/** Valores predeterminados y límites del listado (los mismos que en Elements). */
export const INCIDENT_LIST_DEFAULTS = Object.freeze({ page: 1, limit: 20, sortBy: 'reportedAt' });
export const INCIDENT_LIST_MAX_LIMIT = 100;
export const INCIDENT_SEARCH_MAX_LENGTH = 100;

/** Parámetros de consulta admitidos por GET /api/incidents. */
const LIST_PARAMS = new Set(['page', 'limit', 'status', 'severity', 'elementId', 'search', 'sortBy', 'sortOrder']);

/** Parámetros de consulta admitidos por GET /api/elements/:id/incidents. */
const ELEMENT_INCIDENTS_PARAMS = new Set(['status', 'severity']);

/** Propiedades editables por el usuario (6.12). */
export const INCIDENT_EDITABLE_FIELDS = Object.freeze(['title', 'description', 'severity']);
const EDITABLE = new Set(INCIDENT_EDITABLE_FIELDS);

/** Campos del cuerpo de creación: los editables y el elemento afectado (OCCURRED_ON, 4.3). */
const CREATE_FIELDS = new Set([...INCIDENT_EDITABLE_FIELDS, 'elementId']);

/**
 * Propiedades inmutables, gestionadas por el servidor o administradas por
 * operaciones específicas (6.10, 6.11, 6.12). Al crear: id, status y las fechas
 * las asigna el servidor; el técnico se asigna con su propia operación.
 */
const SERVER_MANAGED_ON_CREATE = new Set([
  'id', 'status', 'reportedAt', 'updatedAt', 'resolvedAt', 'technicianId', 'technician', 'element',
]);

/** Al editar, además, el elemento asociado es inmutable (OCCURRED_ON, 4.3). */
const NOT_EDITABLE = new Set([...SERVER_MANAGED_ON_CREATE, 'elementId']);

const INVALID_BODY = 'El cuerpo de la solicitud debe ser un objeto JSON.';

/** title: obligatorio, texto no vacío, recortado. */
function readTitle(value, problems, { allowMissing }) {
  if (value === undefined && allowMissing) return undefined;
  if (value === undefined || value === null) {
    problems.push(allowMissing ? 'title no puede ser null' : 'title es obligatorio');
  } else if (typeof value !== 'string') {
    problems.push('title debe ser texto');
  } else if (value.trim() === '') {
    problems.push('title no puede estar vacío');
  } else {
    return value.trim();
  }
  return undefined;
}

/** severity: obligatoria, valor exacto del catálogo (minúsculas, sin normalizar). */
function readSeverity(value, problems, { allowMissing }) {
  if (value === undefined && allowMissing) return undefined;
  if (value === null && allowMissing) {
    problems.push('severity no puede ser null');
  } else if (value === undefined || value === null || (!allowMissing && value === '')) {
    problems.push('severity es obligatoria');
  } else if (typeof value === 'string' && value.trim() === '') {
    problems.push('severity no puede estar vacía');
  } else if (typeof value !== 'string' || !INCIDENT_SEVERITIES.includes(value)) {
    problems.push(`severity debe ser uno de: ${INCIDENT_SEVERITIES.join(', ')}`);
  } else {
    return value;
  }
  return undefined;
}

/**
 * Valida y normaliza el cuerpo de creación de un incidente.
 *
 * - title, severity y elementId obligatorios; description opcional.
 * - id, status, fechas y técnico los asigna el servidor u otras operaciones: 400.
 * - elementId: UUID; se normaliza a minúsculas.
 * - description ausente, null o en blanco: no se almacena (3).
 *
 * @returns {{ title: string, severity: string, elementId: string, optional: { description?: string } }}
 * @throws {ValidationError}
 */
export function validateCreateIncidentInput(body) {
  if (!isPlainObject(body)) throw new ValidationError(INVALID_BODY);

  const problems = [];
  const keys = Object.keys(body);

  const managed = keys.filter((k) => SERVER_MANAGED_ON_CREATE.has(k));
  if (managed.length > 0) {
    problems.push(`no se permite enviar ${managed.join(', ')}: los asigna el servidor o una operación específica`);
  }
  const unknown = keys.filter((k) => !CREATE_FIELDS.has(k) && !SERVER_MANAGED_ON_CREATE.has(k));
  if (unknown.length > 0) {
    problems.push(`campos no reconocidos: ${unknown.join(', ')}`);
  }

  const title = readTitle(body.title, problems, { allowMissing: false });
  const severity = readSeverity(body.severity, problems, { allowMissing: false });

  let elementId;
  if (body.elementId === undefined || body.elementId === null || body.elementId === '') {
    problems.push('elementId es obligatorio');
  } else if (!isUuid(body.elementId)) {
    problems.push('elementId no es un UUID válido');
  } else {
    elementId = body.elementId.toLowerCase();
  }

  const optional = {};
  const { description } = body;
  if (description !== undefined && description !== null) {
    if (typeof description !== 'string') {
      problems.push('description debe ser texto');
    } else if (description.trim() !== '') {
      optional.description = description.trim();
    }
  }

  if (problems.length > 0) {
    throw new ValidationError(`Datos del incidente no válidos: ${problems.join('; ')}.`);
  }
  return { title, severity, elementId, optional };
}

/**
 * Valida y normaliza el cuerpo de edición de un incidente (PATCH, 6.12).
 *
 * - Al menos uno de: title, description, severity.
 * - id, status, fechas, elemento (OCCURRED_ON) y técnico: 400.
 * - Campo ausente: no cambia. title y severity no admiten null ni vacío.
 * - description null, vacía o en blanco => null, que elimina la propiedad.
 *
 * El estado del incidente (solo open o in_progress) se comprueba en el servicio.
 *
 * @returns {{ title?: string, severity?: string, description?: string|null }}
 * @throws {ValidationError}
 */
export function validateUpdateIncidentInput(body) {
  if (!isPlainObject(body)) throw new ValidationError(INVALID_BODY);

  const problems = [];
  const keys = Object.keys(body);

  const forbidden = keys.filter((k) => NOT_EDITABLE.has(k));
  if (forbidden.length > 0) {
    problems.push(`no se permite modificar ${forbidden.join(', ')}`);
  }
  const unknown = keys.filter((k) => !EDITABLE.has(k) && !NOT_EDITABLE.has(k));
  if (unknown.length > 0) {
    problems.push(`campos no reconocidos: ${unknown.join(', ')}`);
  }

  const changes = {};
  const title = readTitle(body.title, problems, { allowMissing: true });
  if (title !== undefined) changes.title = title;
  const severity = readSeverity(body.severity, problems, { allowMissing: true });
  if (severity !== undefined) changes.severity = severity;

  if (body.description !== undefined) {
    const { description } = body;
    if (description === null) {
      changes.description = null;
    } else if (typeof description !== 'string') {
      problems.push('description debe ser texto');
    } else {
      changes.description = description.trim() === '' ? null : description.trim();
    }
  }

  if (!INCIDENT_EDITABLE_FIELDS.some((field) => body[field] !== undefined)) {
    problems.push(`debe incluir al menos uno de: ${INCIDENT_EDITABLE_FIELDS.join(', ')}`);
  }

  if (problems.length > 0) {
    throw new ValidationError(`Datos del incidente no válidos: ${problems.join('; ')}.`);
  }
  return changes;
}

/**
 * Cuerpo de la asignación de técnico (6.11): exactamente { technicianId }.
 * @returns {{ technicianId: string }}
 * @throws {ValidationError}
 */
export function validateAssignTechnicianInput(body) {
  if (!isPlainObject(body)) throw new ValidationError(INVALID_BODY);

  const problems = [];
  const unknown = Object.keys(body).filter((k) => k !== 'technicianId');
  if (unknown.length > 0) {
    problems.push(`campos no reconocidos: ${unknown.join(', ')}`);
  }

  let technicianId;
  const raw = body.technicianId;
  if (raw === undefined || raw === null || raw === '') {
    problems.push('technicianId es obligatorio');
  } else if (!isUuid(raw)) {
    problems.push('technicianId no es un UUID válido');
  } else {
    technicianId = raw.toLowerCase();
  }

  if (problems.length > 0) {
    throw new ValidationError(`Datos de la asignación no válidos: ${problems.join('; ')}.`);
  }
  return { technicianId };
}

/**
 * Valida y normaliza los parámetros de GET /api/incidents. Mismas reglas
 * comunes que GET /api/elements (validation/list-query.js):
 * - Parámetros desconocidos o repetidos: 400. Vacíos o en blanco: ausentes.
 * - page y limit: enteros positivos estrictos; limit <= 100.
 * - status, severity, sortBy y sortOrder: valor exacto de su catálogo.
 * - elementId: UUID, normalizado a minúsculas.
 * - search (sobre title): se recorta; como máximo 100 caracteres.
 * - sortOrder ausente: el predeterminado del campo de orden.
 *
 * @returns {{ page: number, limit: number, skip: number, status: string|null,
 *             severity: string|null, elementId: string|null, search: string|null,
 *             sortBy: string, sortOrder: 'asc'|'desc' }}
 * @throws {ValidationError}
 */
export function validateListIncidentsQuery(query = {}) {
  if (!isPlainObject(query)) {
    throw new ValidationError('Los parámetros de consulta no son válidos.');
  }

  const problems = [];
  const unknown = Object.keys(query).filter((k) => !LIST_PARAMS.has(k));
  if (unknown.length > 0) {
    problems.push(`parámetros no reconocidos: ${unknown.join(', ')}`);
  }

  const reader = createQueryReader(query, problems);
  const { page, limit, skip } = readPagination(reader, problems, {
    defaultPage: INCIDENT_LIST_DEFAULTS.page,
    defaultLimit: INCIDENT_LIST_DEFAULTS.limit,
    maxLimit: INCIDENT_LIST_MAX_LIMIT,
  });

  const status = reader.readEnum('status', INCIDENT_STATUSES);
  const severity = reader.readEnum('severity', INCIDENT_SEVERITIES);

  let elementId = reader.read('elementId') ?? null;
  if (elementId !== null) {
    if (isUuid(elementId)) {
      elementId = elementId.toLowerCase();
    } else {
      problems.push('elementId no es un UUID válido');
      elementId = null;
    }
  }

  const search = reader.readSearch('search', INCIDENT_SEARCH_MAX_LENGTH);
  const sortBy = reader.readEnum('sortBy', INCIDENT_SORT_FIELDS) ?? INCIDENT_LIST_DEFAULTS.sortBy;
  const sortOrder = reader.readEnum('sortOrder', SORT_ORDERS) ?? INCIDENT_SORT_DEFAULT_ORDER[sortBy];

  checkSkip(skip, problems);

  if (problems.length > 0) {
    throw new ValidationError(`Parámetros de consulta no válidos: ${problems.join('; ')}.`);
  }
  return { page, limit, skip, status, severity, elementId, search, sortBy, sortOrder };
}

/**
 * Filtros opcionales de GET /api/elements/:id/incidents: status y severity.
 * @returns {{ status: string|null, severity: string|null }}
 * @throws {ValidationError}
 */
export function validateElementIncidentsQuery(query = {}) {
  if (!isPlainObject(query)) {
    throw new ValidationError('Los parámetros de consulta no son válidos.');
  }
  const problems = [];
  const unknown = Object.keys(query).filter((k) => !ELEMENT_INCIDENTS_PARAMS.has(k));
  if (unknown.length > 0) {
    problems.push(`parámetros no reconocidos: ${unknown.join(', ')}`);
  }
  const reader = createQueryReader(query, problems);
  const status = reader.readEnum('status', INCIDENT_STATUSES);
  const severity = reader.readEnum('severity', INCIDENT_SEVERITIES);

  if (problems.length > 0) {
    throw new ValidationError(`Parámetros de consulta no válidos: ${problems.join('; ')}.`);
  }
  return { status, severity };
}

/**
 * Valida el identificador de un incidente y lo normaliza a minúsculas.
 * @throws {ValidationError}
 */
export function validateIncidentId(id) {
  if (!isUuid(id)) {
    throw new ValidationError('El identificador del incidente no es un UUID válido.');
  }
  return id.toLowerCase();
}
