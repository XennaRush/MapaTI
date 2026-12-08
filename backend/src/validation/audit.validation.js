import { ValidationError } from '../errors/http-errors.js';
import { isPlainObject, isUuid } from './element.validation.js';
import { checkSkip, createQueryReader, readPagination } from './list-query.js';

/**
 * Catálogos y validación del registro de auditoría (AuditEvent, modelo v0.4,
 * docs/arquitectura/api-audit.md). Funciones puras: no acceden a Neo4j.
 *
 * Los nombres de acción y los tipos de recurso los fija el backend: nunca
 * proceden de la petición.
 */

/** Acciones auditadas (audit-trail-architecture-v1.md, §2, alcance académico). */
export const AUDIT_ACTIONS = Object.freeze([
  'element.created', 'element.updated', 'element.deactivated', 'element.reactivated',
  'dependency.created', 'dependency.deleted', 'connection.created', 'connection.deleted',
  'incident.created', 'incident.updated', 'incident.deleted',
  'incident.started', 'incident.resolved', 'incident.closed',
  'incident.assigned', 'incident.reassigned', 'incident.unassigned',
  'technician.created', 'technician.updated', 'technician.deactivated', 'technician.reactivated',
  'user.created',
  'authz.denied',
]);

export const AUDIT_RESOURCE_TYPES = Object.freeze(['Element', 'Dependency', 'Connection', 'Incident', 'Technician', 'UserAccount']);
export const AUDIT_OUTCOMES = Object.freeze(['success', 'denied']);

/** actorId de las operaciones del script de cuentas. */
export const SYSTEM_ACTOR = 'system';

export const AUDIT_LIST_DEFAULTS = Object.freeze({ page: 1, limit: 20 });
export const AUDIT_LIST_MAX_LIMIT = 100;
const LIST_PARAMS = new Set(['page', 'limit', 'actorId', 'resourceType', 'resourceId', 'outcome', 'action', 'from', 'to']);

/** Instante ISO 8601 completo con zona (Z u ±hh:mm), como los que devuelve la API. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

/** Id compuesto de una relación: `<origen>:<destino>` con dos UUID. */
export function isCompositeRelationshipId(value) {
  if (typeof value !== 'string') return false;
  const parts = value.split(':');
  return parts.length === 2 && isUuid(parts[0]) && isUuid(parts[1]);
}

/** Identificador de una DEPENDS_ON: `<dependiente>:<requerido>` (la dirección importa). */
export function dependencyResourceId(dependentId, requiredId) {
  return `${dependentId.toLowerCase()}:${requiredId.toLowerCase()}`;
}

/**
 * Identificador de una CONNECTED_TO: los dos UUID en orden lexicográfico. La
 * conexión no tiene dirección, así que el mismo par produce siempre el mismo id
 * (el historial de una conexión no depende de desde qué elemento se gestionó).
 */
export function connectionResourceId(elementId, otherId) {
  return [elementId.toLowerCase(), otherId.toLowerCase()].sort().join(':');
}

export function isValidResourceId(value) {
  return isUuid(value) || isCompositeRelationshipId(value);
}

/**
 * Descripción de un evento antes de escribirlo. Un valor fuera de catálogo es
 * un error de programación (500) y, en una escritura auditada, revierte la
 * operación (fallo cerrado).
 */
export function validateAuditEvent({ action, resourceType, resourceId, outcome }) {
  if (!AUDIT_ACTIONS.includes(action)) throw new Error('Acción de auditoría desconocida.');
  if (!AUDIT_RESOURCE_TYPES.includes(resourceType)) throw new Error('Tipo de recurso de auditoría desconocido.');
  if (!AUDIT_OUTCOMES.includes(outcome)) throw new Error('Resultado de auditoría desconocido.');
  if (resourceId !== undefined && resourceId !== null && !isValidResourceId(resourceId)) {
    throw new Error('Identificador de recurso de auditoría no válido.');
  }
  return { action, resourceType, resourceId: resourceId ? resourceId.toLowerCase() : null, outcome };
}

/** Parámetros de GET /api/audit-events. */
export function validateListAuditEventsQuery(query = {}) {
  if (!isPlainObject(query)) {
    throw new ValidationError('Los parámetros de consulta no son válidos.');
  }

  const problems = [];
  const unknown = Object.keys(query).filter((k) => !LIST_PARAMS.has(k));
  if (unknown.length > 0) problems.push(`parámetros no reconocidos: ${unknown.join(', ')}`);

  const reader = createQueryReader(query, problems);
  const { page, limit, skip } = readPagination(reader, problems, {
    defaultPage: AUDIT_LIST_DEFAULTS.page,
    defaultLimit: AUDIT_LIST_DEFAULTS.limit,
    maxLimit: AUDIT_LIST_MAX_LIMIT,
  });

  const actorId = reader.read('actorId') ?? null;
  if (actorId !== null && actorId !== SYSTEM_ACTOR && !isUuid(actorId)) {
    problems.push(`actorId debe ser un UUID o "${SYSTEM_ACTOR}"`);
  }
  const resourceId = reader.read('resourceId') ?? null;
  if (resourceId !== null && !isValidResourceId(resourceId)) {
    problems.push('resourceId debe ser un UUID o un par <UUID>:<UUID>');
  }
  const resourceType = reader.readEnum('resourceType', AUDIT_RESOURCE_TYPES);
  const outcome = reader.readEnum('outcome', AUDIT_OUTCOMES);
  const action = reader.readEnum('action', AUDIT_ACTIONS);

  const readInstant = (name) => {
    const value = reader.read(name);
    if (value === undefined) return null;
    if (!ISO_INSTANT.test(value) || Number.isNaN(Date.parse(value))) {
      problems.push(`${name} debe ser una fecha y hora ISO 8601 con zona horaria`);
      return null;
    }
    return new Date(value).toISOString();
  };
  const from = readInstant('from');
  const to = readInstant('to');
  if (from && to && from > to) problems.push('from no puede ser posterior a to');

  checkSkip(skip, problems);
  if (problems.length > 0) {
    throw new ValidationError(`Parámetros de consulta no válidos: ${problems.join('; ')}.`);
  }
  return {
    page, limit, skip,
    actorId: actorId === null || actorId === SYSTEM_ACTOR ? actorId : actorId.toLowerCase(),
    resourceType, resourceId: resourceId === null ? null : resourceId.toLowerCase(),
    outcome, action, from, to,
  };
}
