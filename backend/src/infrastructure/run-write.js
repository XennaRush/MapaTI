import { withSession } from './neo4j-session.js';
import { NEO4J_WRITE_TRANSACTION_TIMEOUT_MS } from './write-queue.js';

/**
 * Camino común de todas las escrituras del grafo (modelo v0.3, 6.9).
 *
 * Devuelve `runWrite(work)`, que:
 * 1. Espera turno en la cola global de escritura (`writeQueue.enqueue`).
 * 2. Abre una sesión del driver compartido con `withSession`, que la cierra
 *    siempre; un fallo al cerrarla nunca sustituye al resultado ni al error
 *    de la operación.
 * 3. Ejecuta `work(tx)` en UNA transacción `executeWrite` con tiempo máximo
 *    (NEO4J_WRITE_TRANSACTION_TIMEOUT_MS). `work` contiene las lecturas de
 *    comprobación y la escritura. Si lanza un error, el driver revierte la
 *    transacción y lo propaga; solo reintenta los errores transitorios de Neo4j.
 * 4. Libera la cola al terminar, con éxito o con error.
 *
 * Las dependencias se inyectan para poder probar los servicios sin Neo4j.
 *
 * @param {object} deps
 * @param {() => import('neo4j-driver').Session} deps.openSession
 * @param {{ enqueue: (operation: () => Promise<unknown>) => Promise<unknown> }} deps.writeQueue
 * @param {string} [deps.tag] Prefijo del registro de fallos al cerrar la sesión.
 * @returns {<T>(work: (tx: import('neo4j-driver').ManagedTransaction) => Promise<T>) => Promise<T>}
 */
export function createRunWrite({ openSession, writeQueue, tag = 'neo4j' }) {
  if (typeof openSession !== 'function' || typeof writeQueue?.enqueue !== 'function') {
    throw new TypeError('createRunWrite requiere openSession y writeQueue.');
  }

  return function runWrite(work) {
    return writeQueue.enqueue(() =>
      withSession(
        openSession,
        (session) => session.executeWrite(work, { timeout: NEO4J_WRITE_TRANSACTION_TIMEOUT_MS }),
        { tag },
      ),
    );
  };
}
