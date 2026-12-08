import { randomUUID } from 'node:crypto';

import { withSession } from '../infrastructure/neo4j-session.js';
import { createRunWrite, requireAuditContext } from '../infrastructure/run-write.js';
import * as auditRepository from '../repositories/audit.repository.js';
import { buildPagination } from './element.service.js';
import { validateAuditEvent, validateListAuditEventsQuery } from '../validation/audit.validation.js';

/**
 * Registro de auditoría (AuditEvent, modelo v0.4).
 *
 * - Los eventos `success` NO se crean aquí: los crea runWrite dentro de la
 *   transacción de cada escritura auditada (infrastructure/run-write.js).
 * - `recordDenied`: evento `authz.denied` (`outcome: 'denied'`) de un intento
 *   de escritura rechazado con 403, en su PROPIA transacción, por la cola
 *   global (runWrite). Quien lo llama (authorize) aplica fallo abierto.
 * - `listAuditEvents`: consulta paginada (solo lectura, executeRead).
 * - No hay operaciones de modificación ni de eliminación de eventos.
 */
const LOG_TAG = 'audit';

export function createAuditService({ openSession, writeQueue, repository = auditRepository }) {
  if (typeof openSession !== 'function' || !writeQueue) {
    throw new TypeError('createAuditService requiere openSession y writeQueue.');
  }
  const runWrite = createRunWrite({ openSession, writeQueue, tag: LOG_TAG, auditRepository: repository });
  const runRead = (work) => withSession(openSession, (session) => session.executeRead(work), { tag: LOG_TAG });

  /** @param {{ actorId: string, requestId?: string, resourceType: string, resourceId?: string|null }} attempt */
  async function recordDenied({ actorId, requestId, resourceType, resourceId = null }) {
    const context = requireAuditContext({ actorId, requestId });
    const event = validateAuditEvent({ action: 'authz.denied', resourceType, resourceId, outcome: 'denied' });
    const id = randomUUID();
    await runWrite((tx) => repository.createAuditEvent(tx, { id, ...context, ...event }));
    return id;
  }

  async function listAuditEvents(rawQuery) {
    const { page, limit, skip, ...filters } = validateListAuditEventsQuery(rawQuery);
    const { total, items } = await runRead(async (tx) => {
      const count = await repository.countAuditEvents(tx, filters);
      const rows = skip < count ? await repository.listAuditEvents(tx, { ...filters, skip, limit }) : [];
      return { total: count, items: rows };
    });
    return { items, pagination: buildPagination({ page, limit, total }) };
  }

  return Object.freeze({ recordDenied, listAuditEvents });
}
