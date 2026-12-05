import { randomUUID } from 'node:crypto';

import { NotFoundError } from '../errors/http-errors.js';
import { withSession } from '../infrastructure/neo4j-session.js';
import { NEO4J_WRITE_TRANSACTION_TIMEOUT_MS } from '../infrastructure/write-queue.js';
import * as elementRepository from '../repositories/element.repository.js';
import { validateCreateElementInput, validateElementId } from '../validation/element.validation.js';

/**
 * Operaciones de negocio de Element.
 *
 * Las dependencias se inyectan para poder probar el servicio sin Neo4j:
 * - openSession(): abre una sesión del driver compartido sobre la base configurada.
 * - writeQueue: la cola global de escritura del proceso.
 * - repository: acceso a datos (por defecto, repositories/element.repository.js).
 *
 * La instancia real se construye en app.js con el driver compartido y la cola global.
 */
const LOG_TAG = 'elements';

export function createElementService({ openSession, writeQueue, repository = elementRepository }) {
  if (typeof openSession !== 'function' || !writeQueue) {
    throw new TypeError('createElementService requiere openSession y writeQueue.');
  }

  /**
   * Registra un elemento (modelo v0.3, 6.9):
   * 1. Validación local, fuera de la cola.
   * 2. Espera de turno en la cola global.
   * 3. Escritura en una única transacción con tiempo máximo.
   * 4. Cierre de la sesión y liberación de la cola, con éxito o con error.
   */
  async function createElement(input) {
    const data = validateCreateElementInput(input);
    // El id se genera fuera de la función transaccional: si executeWrite reintenta,
    // usa el mismo y el MERGE del repositorio devuelve el nodo ya creado (idempotencia).
    const id = randomUUID();

    return writeQueue.enqueue(() =>
      withSession(
        openSession,
        (session) => session.executeWrite(
          (tx) => repository.createElement(tx, { id, ...data }),
          { timeout: NEO4J_WRITE_TRANSACTION_TIMEOUT_MS },
        ),
        { tag: LOG_TAG },
      ),
    );
  }

  /** Consulta un elemento por id. Es una lectura: no pasa por la cola. */
  async function getElementById(rawId) {
    const id = validateElementId(rawId);

    const element = await withSession(
      openSession,
      (session) => session.executeRead((tx) => repository.findElementById(tx, id)),
      { tag: LOG_TAG },
    );

    if (!element) {
      throw new NotFoundError('Elemento no encontrado.');
    }
    return element;
  }

  return Object.freeze({ createElement, getElementById });
}
