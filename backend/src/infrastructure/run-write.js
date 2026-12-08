import { randomUUID } from 'node:crypto';

import * as auditRepository from '../repositories/audit.repository.js';
import { validateAuditEvent } from '../validation/audit.validation.js';
import { withSession } from './neo4j-session.js';
import { NEO4J_WRITE_TRANSACTION_TIMEOUT_MS } from './write-queue.js';

/**
 * Camino común de todas las escrituras del grafo (modelo v0.3, 6.9; auditoría:
 * modelo v0.4, §3).
 *
 * Devuelve `runWrite(work, options)`, que:
 * 1. Espera turno en la cola global de escritura (`writeQueue.enqueue`).
 * 2. Abre una sesión del driver compartido con `withSession`, que la cierra
 *    siempre; un fallo al cerrarla nunca sustituye al resultado ni al error
 *    de la operación.
 * 3. Ejecuta `work(tx, audit)` en UNA transacción `executeWrite` con tiempo
 *    máximo (NEO4J_WRITE_TRANSACTION_TIMEOUT_MS). `work` contiene las lecturas
 *    de comprobación y la escritura. Si lanza un error, el driver revierte la
 *    transacción y lo propaga; solo reintenta los errores transitorios de Neo4j.
 * 4. Libera la cola al terminar, con éxito o con error.
 *
 * Escrituras auditadas (`options.audit = { actorId, requestId }`):
 * - `work` recibe un registrador y declara su evento con
 *   `audit.record({ action, resourceType, resourceId })` cuando la escritura
 *   del dominio se ha aplicado.
 * - Al terminar `work`, y DENTRO DE LA MISMA FUNCIÓN TRANSACCIONAL, se crea el
 *   AuditEvent (`outcome: 'success'`). Cambio y evento se confirman juntos o
 *   se revierten juntos.
 * - Fallo cerrado: si `work` no declara ningún evento, si el evento no es
 *   válido o si su escritura falla, se lanza un error y la transacción entera
 *   (también el cambio del dominio) se revierte.
 * - Los ids de los eventos se generan una vez, fuera de los intentos: si el
 *   driver reintenta la transacción, el MERGE por id no duplica el evento.
 *
 * Las dependencias se inyectan para poder probar los servicios sin Neo4j.
 *
 * @param {object} deps
 * @param {() => import('neo4j-driver').Session} deps.openSession
 * @param {{ enqueue: (operation: () => Promise<unknown>) => Promise<unknown> }} deps.writeQueue
 * @param {string} [deps.tag] Prefijo del registro de fallos al cerrar la sesión.
 * @param {object} [deps.auditRepository] Repositorio de AuditEvent (pruebas).
 */
export function createRunWrite({ openSession, writeQueue, tag = 'neo4j', auditRepository: auditRepo = auditRepository }) {
  if (typeof openSession !== 'function' || typeof writeQueue?.enqueue !== 'function') {
    throw new TypeError('createRunWrite requiere openSession y writeQueue.');
  }

  function execute(transactionWork) {
    return writeQueue.enqueue(() =>
      withSession(
        openSession,
        (session) => session.executeWrite(transactionWork, { timeout: NEO4J_WRITE_TRANSACTION_TIMEOUT_MS }),
        { tag },
      ),
    );
  }

  return function runWrite(work, { audit } = {}) {
    if (audit === undefined) return execute((tx) => work(tx));

    const context = requireAuditContext(audit);
    const eventIds = [];
    return execute(async (tx) => {
      const events = [];
      const recorder = Object.freeze({
        record({ action, resourceType, resourceId = null }) {
          events.push(validateAuditEvent({ action, resourceType, resourceId, outcome: 'success' }));
        },
      });
      const result = await work(tx, recorder);
      if (events.length === 0) throw new Error('Escritura auditada sin evento de auditoría.');
      for (const [index, event] of events.entries()) {
        eventIds[index] ??= randomUUID();
        await auditRepo.createAuditEvent(tx, { id: eventIds[index], ...context, ...event });
      }
      return result;
    });
  };
}

/** Contexto de auditoría obligatorio: actor (UserAccount.id o «system») y requestId opcional. */
export function requireAuditContext(context) {
  if (typeof context?.actorId !== 'string' || context.actorId === '') {
    throw new Error('Escritura auditada sin actor.');
  }
  const requestId = typeof context.requestId === 'string' && context.requestId !== '' ? context.requestId : null;
  return Object.freeze({ actorId: context.actorId, requestId });
}
