import { randomUUID } from 'node:crypto';

import { ConflictError, NotFoundError } from '../errors/http-errors.js';
import { withSession } from '../infrastructure/neo4j-session.js';
import { NEO4J_WRITE_TRANSACTION_TIMEOUT_MS } from '../infrastructure/write-queue.js';
import * as elementRepository from '../repositories/element.repository.js';
import {
  validateCreateElementInput,
  validateElementId,
  validateEmptyBody,
  validateListElementsQuery,
  validateUpdateElementInput,
} from '../validation/element.validation.js';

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

const NOT_FOUND_MESSAGE = 'Elemento no encontrado.';
const STATE_CHANGED_MESSAGE = 'El estado del elemento cambió durante la operación. Vuelve a intentarlo.';

export function createElementService({ openSession, writeQueue, repository = elementRepository }) {
  if (typeof openSession !== 'function' || !writeQueue) {
    throw new TypeError('createElementService requiere openSession y writeQueue.');
  }

  /**
   * Infraestructura común de todas las escrituras (6.9): turno en la cola global,
   * sesión del driver compartido cerrada siempre (withSession) y una única
   * transacción executeWrite con tiempo máximo. `work(tx)` contiene las lecturas
   * de comprobación y la escritura; si lanza un error, el driver revierte la
   * transacción y propaga ese error (solo reintenta errores transitorios de Neo4j).
   */
  function runWrite(work) {
    return writeQueue.enqueue(() =>
      withSession(
        openSession,
        (session) => session.executeWrite(work, { timeout: NEO4J_WRITE_TRANSACTION_TIMEOUT_MS }),
        { tag: LOG_TAG },
      ),
    );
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

    return runWrite((tx) => repository.createElement(tx, { id, ...data }));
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
      throw new NotFoundError(NOT_FOUND_MESSAGE);
    }
    return element;
  }

  /**
   * Lista elementos con filtros, orden y paginación. Es una lectura: no pasa por la cola.
   * El conteo y la página se leen en la misma transacción de lectura (executeRead).
   * Si la página empieza después del último elemento, no se consulta: data vacía y total real.
   */
  async function listElements(rawQuery) {
    const criteria = validateListElementsQuery(rawQuery);
    const { page, limit, skip, kind, status, search, sortBy, sortOrder } = criteria;
    const filters = { kind, status, search };

    const { total, items } = await withSession(
      openSession,
      (session) => session.executeRead(async (tx) => {
        const count = await repository.countElements(tx, filters);
        const rows = skip < count
          ? await repository.listElements(tx, { ...filters, sortBy, sortOrder, skip, limit })
          : [];
        return { total: count, items: rows };
      }),
      { tag: LOG_TAG },
    );

    return { items, pagination: buildPagination({ page, limit, total }) };
  }

  /**
   * Edita name, kind, description o location (6.12), tanto en elementos activos
   * como inactivos. No cambia status ni relaciones; actualiza updatedAt.
   * Última escritura gana: no hay control optimista de concurrencia.
   */
  async function updateElement(rawId, input) {
    const id = validateElementId(rawId);
    const changes = validateUpdateElementInput(input);

    const element = await runWrite((tx) => repository.updateElement(tx, id, changes));
    if (!element) {
      throw new NotFoundError(NOT_FOUND_MESSAGE);
    }
    return element;
  }

  /**
   * Desactiva un elemento: active -> inactive (6.13). Se permite aunque tenga
   * incidentes pendientes; en ese caso se advierte. Lectura del estado, decisión
   * y escritura protegida ocurren en la misma transacción.
   * @returns {Promise<{ element: object, warnings: object[] }>}
   */
  async function deactivateElement(rawId, body) {
    const id = validateElementId(rawId);
    validateEmptyBody(body);

    return runWrite(async (tx) => {
      const state = await repository.getDeactivationState(tx, id);
      if (!state) throw new NotFoundError(NOT_FOUND_MESSAGE);
      if (state.status === 'inactive') throw new ConflictError('El elemento ya está inactivo.');
      if (state.status !== 'active') throw new ConflictError('El estado actual del elemento no permite desactivarlo.');

      const element = await repository.deactivateElement(tx, id);
      if (!element) throw new ConflictError(STATE_CHANGED_MESSAGE);

      return { element, warnings: buildDeactivationWarnings(state) };
    });
  }

  /**
   * Reactiva un elemento: inactive -> active (6.13). Rechaza la operación si el
   * elemento forma parte de un ciclo de DEPENDS_ON y advierte de las relaciones
   * conservadas, que vuelven a participar en las consultas.
   * @returns {Promise<{ element: object, warnings: object[] }>}
   */
  async function reactivateElement(rawId, body) {
    const id = validateElementId(rawId);
    validateEmptyBody(body);

    return runWrite(async (tx) => {
      const state = await repository.getReactivationState(tx, id);
      if (!state) throw new NotFoundError(NOT_FOUND_MESSAGE);
      if (state.status === 'active') throw new ConflictError('El elemento ya está activo.');
      if (state.status !== 'inactive') throw new ConflictError('El estado actual del elemento no permite reactivarlo.');
      // Solo continúa si la comprobación de ciclos devolvió exactamente false.
      // Un valor ausente o no booleano se rechaza sin escribir: no se puede verificar.
      if (typeof state.inCycle !== 'boolean') {
        throw new ConflictError(
          'No fue posible verificar la integridad de las dependencias del elemento. No se ha reactivado.',
        );
      }
      if (state.inCycle === true) {
        throw new ConflictError(
          'No se puede reactivar el elemento: forma parte de un ciclo de dependencias (DEPENDS_ON). '
          + 'El grafo debe revisarse antes de reactivarlo.',
        );
      }

      const element = await repository.reactivateElement(tx, id);
      if (!element) throw new ConflictError(STATE_CHANGED_MESSAGE);

      return { element, warnings: buildReactivationWarnings(state) };
    });
  }

  return Object.freeze({
    createElement,
    getElementById,
    listElements,
    updateElement,
    deactivateElement,
    reactivateElement,
  });
}

/** Metadatos de paginación. Una página fuera de rango no es un error. */
export function buildPagination({ page, limit, total }) {
  const totalPages = Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1,
  };
}

/** Advertencias de la desactivación: vacía si no hay incidentes pendientes. */
export function buildDeactivationWarnings({ pendingIncidents }) {
  if (!(pendingIncidents > 0)) return [];
  const message = pendingIncidents === 1
    ? 'El elemento tiene 1 incidente abierto o en progreso asociado. La desactivación no lo modifica.'
    : `El elemento tiene ${pendingIncidents} incidentes abiertos o en progreso asociados. La desactivación no los modifica.`;
  return [{ code: 'PENDING_INCIDENTS', count: pendingIncidents, message }];
}

/** Advertencias de la reactivación: vacía si el elemento no conserva relaciones. */
export function buildReactivationWarnings({ dependsOnOutgoing, dependsOnIncoming, connectedTo }) {
  const total = dependsOnOutgoing + dependsOnIncoming + connectedTo;
  if (!(total > 0)) return [];
  const relations = total === 1 ? '1 relación' : `${total} relaciones`;
  return [{
    code: 'RETAINED_RELATIONSHIPS',
    counts: { dependsOnOutgoing, dependsOnIncoming, connectedTo },
    message: `El elemento conserva ${relations} (DEPENDS_ON y CONNECTED_TO). Vuelven a participar en las `
      + 'consultas, como el análisis de impacto, cuando los demás elementos implicados también están activos.',
  }];
}
