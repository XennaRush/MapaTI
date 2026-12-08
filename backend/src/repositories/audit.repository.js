import neo4j from 'neo4j-driver';

/**
 * Acceso a datos de AuditEvent (modelo v0.4, §3). Cypher de texto fijo y
 * parametrizado: ningún parámetro externo forma parte del texto de la consulta.
 *
 * Append-only POR POLÍTICA DE LA APLICACIÓN: este módulo solo crea y lee
 * eventos. No existe ninguna consulta que los modifique o elimine. No es una
 * garantía de la base de datos: quien tenga credenciales de Neo4j puede
 * alterarlos (audit-trail-architecture-v1.md, §4.1).
 *
 * AuditEvent no tiene relaciones: actorId y resourceId son referencias escalares.
 */

/**
 * Alta idempotente por `id` (generado fuera de la función transaccional): si
 * el driver reintenta la transacción, el evento no se duplica. Las propiedades
 * opcionales con valor null no se almacenan (SET x = null no crea la propiedad).
 */
const CREATE_AUDIT_EVENT = `
MERGE (a:AuditEvent {id: $id})
  ON CREATE SET
    a.actorId = $actorId,
    a.action = $action,
    a.resourceType = $resourceType,
    a.resourceId = $resourceId,
    a.occurredAt = datetime(),
    a.outcome = $outcome,
    a.requestId = $requestId
RETURN a.id AS id
`;

const FILTERS = `
WHERE ($actorId IS NULL OR a.actorId = $actorId)
  AND ($resourceType IS NULL OR a.resourceType = $resourceType)
  AND ($resourceId IS NULL OR a.resourceId = $resourceId)
  AND ($outcome IS NULL OR a.outcome = $outcome)
  AND ($action IS NULL OR a.action = $action)
  AND ($from IS NULL OR a.occurredAt >= datetime($from))
  AND ($to IS NULL OR a.occurredAt <= datetime($to))
`;

const COUNT_AUDIT_EVENTS = `
MATCH (a:AuditEvent)
${FILTERS}
RETURN count(a) AS total
`;

/** Orden determinista: más recientes primero; a igual instante, por id. */
const LIST_AUDIT_EVENTS = `
MATCH (a:AuditEvent)
${FILTERS}
WITH a
ORDER BY a.occurredAt DESC, a.id DESC
SKIP $skip
LIMIT $limit
OPTIONAL MATCH (u:UserAccount {id: a.actorId})
RETURN a, u.displayName AS actorDisplayName
ORDER BY a.occurredAt DESC, a.id DESC
`;

export const AUDIT_QUERIES = Object.freeze({ CREATE_AUDIT_EVENT, COUNT_AUDIT_EVENTS, LIST_AUDIT_EVENTS });

function serializeDateTime(value) {
  return neo4j.isDateTime(value) ? value.toString() : null;
}

/** Nodo -> contrato público. Solo las propiedades del modelo. */
export function toAuditEvent(node, actorDisplayName = null) {
  const p = node.properties;
  return {
    id: p.id,
    actor: { id: p.actorId, displayName: typeof actorDisplayName === 'string' ? actorDisplayName : null },
    action: p.action,
    resourceType: p.resourceType,
    resourceId: p.resourceId ?? null,
    occurredAt: serializeDateTime(p.occurredAt),
    outcome: p.outcome,
    requestId: p.requestId ?? null,
  };
}

/** @param {{ id, actorId, action, resourceType, resourceId?, outcome, requestId? }} event */
export async function createAuditEvent(tx, { id, actorId, action, resourceType, resourceId = null, outcome, requestId = null }) {
  const result = await tx.run(CREATE_AUDIT_EVENT, { id, actorId, action, resourceType, resourceId, outcome, requestId });
  const createdId = result.records[0]?.get('id');
  if (createdId !== id) throw new Error('No se pudo registrar el evento de auditoría.');
  return createdId;
}

function filterParams({ actorId = null, resourceType = null, resourceId = null, outcome = null, action = null, from = null, to = null }) {
  return { actorId, resourceType, resourceId, outcome, action, from, to };
}

export async function countAuditEvents(tx, filters) {
  const result = await tx.run(COUNT_AUDIT_EVENTS, filterParams(filters));
  return Number(result.records[0]?.get('total') ?? 0);
}

export async function listAuditEvents(tx, { skip, limit, ...filters }) {
  const result = await tx.run(LIST_AUDIT_EVENTS, { ...filterParams(filters), skip: neo4j.int(skip), limit: neo4j.int(limit) });
  return result.records.map((record) => toAuditEvent(record.get('a'), record.get('actorDisplayName')));
}
