import { unexpectedResponse } from './client.js';
import { isPagination } from './elements.js';

/**
 * API del registro de auditoría (docs/arquitectura/api-audit.md). Solo
 * lectura y solo para cuentas con `audit:read` (admin): el backend responde 403
 * a cualquier otra.
 *
 * GET /api/audit-events: page, limit (máx. 100), actorId, resourceType,
 * resourceId, outcome, action, from, to (ISO 8601 con zona). Orden: más
 * recientes primero. El actor llega con su displayName; nunca con email.
 */

export const AUDIT_RESOURCE_TYPES = Object.freeze(['Element', 'Dependency', 'Connection', 'Incident', 'Technician', 'UserAccount']);
export const AUDIT_OUTCOMES = Object.freeze(['success', 'denied']);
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
export const AUDIT_LIST_DEFAULTS = Object.freeze({ page: 1, limit: 20 });
export const AUDIT_LIST_MAX_LIMIT = 100;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNullableText = (value) => value === null || typeof value === 'string';

export function isAuditEvent(value) {
  return isObject(value)
    && typeof value.id === 'string'
    && isObject(value.actor) && typeof value.actor.id === 'string' && isNullableText(value.actor.displayName)
    && typeof value.action === 'string'
    && typeof value.resourceType === 'string'
    && isNullableText(value.resourceId)
    && typeof value.occurredAt === 'string'
    && AUDIT_OUTCOMES.includes(value.outcome)
    && isNullableText(value.requestId);
}

/** Solo las propiedades del contrato (descarta cualquier otra). */
function toAuditEvent(value) {
  return {
    id: value.id,
    actor: { id: value.actor.id, displayName: value.actor.displayName },
    action: value.action,
    resourceType: value.resourceType,
    resourceId: value.resourceId,
    occurredAt: value.occurredAt,
    outcome: value.outcome,
    requestId: value.requestId,
  };
}

/**
 * @param {{ page: number, limit: number, actorId?: string|null, resourceType?: string|null, resourceId?: string|null,
 *   outcome?: string|null, action?: string|null, from?: string|null, to?: string|null }} params
 */
export async function listAuditEvents(client, params, { signal } = {}) {
  const body = await client.request('/api/audit-events', {
    query: {
      page: params.page,
      limit: params.limit,
      actorId: params.actorId,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      outcome: params.outcome,
      action: params.action,
      from: params.from,
      to: params.to,
    },
    signal,
  });
  if (!isObject(body) || !Array.isArray(body.data) || !body.data.every(isAuditEvent) || !isPagination(body.pagination)) {
    throw unexpectedResponse();
  }
  return { items: body.data.map(toAuditEvent), pagination: body.pagination };
}
