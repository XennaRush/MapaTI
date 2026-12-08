import { ConflictError, NotFoundError } from '../errors/http-errors.js';
import { withSession } from '../infrastructure/neo4j-session.js';
import { createRunWrite } from '../infrastructure/run-write.js';
import * as relationshipRepository from '../repositories/relationship.repository.js';
import { bindActor } from '../security/actor.js';
import { connectionResourceId, dependencyResourceId } from '../validation/audit.validation.js';
import { validateElementId, validateEmptyBody } from '../validation/element.validation.js';
import {
  validateConnectionPair,
  validateCreateConnectionInput,
  validateCreateDependencyInput,
  validateDependencyPair,
} from '../validation/relationship.validation.js';

/**
 * Operaciones de negocio de las relaciones entre elementos (modelo v0.3):
 * DEPENDS_ON (4.1, 6.3) y CONNECTED_TO (4.2, 6.7).
 *
 * - Las validaciones locales (UUID, cuerpo, autorrelación) se hacen antes de la
 *   cola: una petición inválida no ocupa la cola ni abre sesión.
 * - Las escrituras usan runWrite (infrastructure/run-write.js): cola global y
 *   una única transacción executeWrite. Dentro de ella se leen la existencia, el
 *   estado, los duplicados y, en DEPENDS_ON, los ciclos; después se escribe.
 *   Cualquier rechazo lanza un error que revierte la transacción.
 * - Los listados son lecturas: no pasan por la cola.
 *
 * Las dependencias se inyectan para poder probar el servicio sin Neo4j.
 *
 * Escrituras auditadas (`forActor`): el AuditEvent usa como resourceId el id
 * compuesto de la relación (`<dependiente>:<requerido>` en DEPENDS_ON; los dos
 * UUID ordenados en CONNECTED_TO), en la misma transacción.
 */
const LOG_TAG = 'relationships';

export const RELATIONSHIP_MESSAGES = Object.freeze({
  ELEMENT_NOT_FOUND: 'Elemento no encontrado.',
  REQUIRED_NOT_FOUND: 'El elemento requerido no existe.',
  CONNECTED_NOT_FOUND: 'El elemento a conectar no existe.',
  DEPENDENT_INACTIVE: 'El elemento dependiente está inactivo y no admite dependencias nuevas.',
  REQUIRED_INACTIVE: 'El elemento requerido está inactivo y no admite dependencias nuevas.',
  ELEMENT_INACTIVE_CONNECTION: 'El elemento está inactivo y no admite conexiones nuevas.',
  CONNECTED_INACTIVE: 'El elemento a conectar está inactivo y no admite conexiones nuevas.',
  INVALID_STATE: 'El estado actual de uno de los elementos no permite crear la relación.',
  DEPENDENCY_EXISTS: 'La dependencia ya existe.',
  CONNECTION_EXISTS: 'Los elementos ya están conectados.',
  CYCLE: 'No se puede crear la dependencia: generaría un ciclo de dependencias (DEPENDS_ON).',
  CYCLE_UNVERIFIED: 'No fue posible verificar que la dependencia no genere un ciclo. No se ha creado.',
  STATE_CHANGED: 'El estado de los elementos cambió durante la operación. Vuelve a intentarlo.',
  DEPENDENCY_NOT_FOUND: 'La dependencia no existe.',
  CONNECTION_NOT_FOUND: 'La conexión no existe.',
});
const M = RELATIONSHIP_MESSAGES;

/**
 * Orden canónico de CONNECTED_TO (4.2): del UUID menor al mayor. Los UUID ya
 * están normalizados a minúsculas, y para caracteres hexadecimales y '-' la
 * comparación de cadenas de JavaScript coincide con la de Cypher.
 * @returns {{ lowId: string, highId: string }}
 */
export function canonicalConnectionPair(idA, idB) {
  return idA < idB ? { lowId: idA, highId: idB } : { lowId: idB, highId: idA };
}

/** Solo un elemento 'active' admite relaciones nuevas (6.6). */
function assertCanRelate(status, inactiveMessage) {
  if (status === 'active') return;
  throw new ConflictError(status === 'inactive' ? inactiveMessage : M.INVALID_STATE);
}

export function createRelationshipService({ openSession, writeQueue, repository = relationshipRepository }) {
  if (typeof openSession !== 'function' || !writeQueue) {
    throw new TypeError('createRelationshipService requiere openSession y writeQueue.');
  }

  const runWrite = createRunWrite({ openSession, writeQueue, tag: LOG_TAG });

  function runRead(work) {
    return withSession(openSession, (session) => session.executeRead(work), { tag: LOG_TAG });
  }

  /** Existencia de ambos elementos (6.2): 404 si falta alguno. */
  async function readExistingPair(tx, firstId, secondId, secondMissingMessage) {
    const state = await repository.getPairState(tx, firstId, secondId);
    if (state.firstExists !== true) throw new NotFoundError(M.ELEMENT_NOT_FOUND);
    if (state.secondExists !== true) throw new NotFoundError(secondMissingMessage);
    return state;
  }

  // -------------------------------------------------------------- DEPENDS_ON

  /**
   * Crea `dependiente -[:DEPENDS_ON]-> requerido`. Comprobaciones, en este
   * orden y en la misma transacción: existencia (404), estado activo (409),
   * duplicado (409), ciclo (409). Solo un resultado de ciclo exactamente
   * `false` permite escribir; cualquier otro valor se rechaza (409).
   * @returns {Promise<{ dependentId: string, requiredId: string }>}
   */
  async function createDependency(actor, rawDependentId, body) {
    const { dependentId, requiredId } = validateCreateDependencyInput(rawDependentId, body);

    return runWrite(async (tx, audit) => {
      const state = await readExistingPair(tx, dependentId, requiredId, M.REQUIRED_NOT_FOUND);
      assertCanRelate(state.firstStatus, M.DEPENDENT_INACTIVE);
      assertCanRelate(state.secondStatus, M.REQUIRED_INACTIVE);

      const exists = await repository.dependencyExists(tx, dependentId, requiredId);
      if (exists === true) throw new ConflictError(M.DEPENDENCY_EXISTS);
      if (exists !== false) throw new ConflictError(M.STATE_CHANGED);

      const cycle = await repository.wouldCreateCycle(tx, dependentId, requiredId);
      if (cycle === true) throw new ConflictError(M.CYCLE);
      if (cycle !== false) throw new ConflictError(M.CYCLE_UNVERIFIED);

      const created = await repository.createDependency(tx, dependentId, requiredId);
      if (!created) throw new ConflictError(M.STATE_CHANGED);
      audit.record({ action: 'dependency.created', resourceType: 'Dependency', resourceId: dependencyResourceId(dependentId, requiredId) });
      return created;
    }, { audit: actor });
  }

  /**
   * Elimina `dependiente -[:DEPENDS_ON]-> requerido`, aunque alguno esté
   * inactivo (6.15). 404 si un elemento o la relación no existen.
   */
  async function deleteDependency(actor, rawDependentId, rawRequiredId, body) {
    const { dependentId, requiredId } = validateDependencyPair(rawDependentId, rawRequiredId);
    validateEmptyBody(body);

    await runWrite(async (tx, audit) => {
      await readExistingPair(tx, dependentId, requiredId, M.REQUIRED_NOT_FOUND);
      const deleted = await repository.deleteDependency(tx, dependentId, requiredId);
      if (!(deleted > 0)) throw new NotFoundError(M.DEPENDENCY_NOT_FOUND);
      audit.record({ action: 'dependency.deleted', resourceType: 'Dependency', resourceId: dependencyResourceId(dependentId, requiredId) });
    }, { audit: actor });
  }

  /**
   * Dependencias salientes (dependsOn: lo que el elemento necesita) y entrantes
   * (dependents: lo que lo necesita), incluidos los vecinos inactivos.
   * @returns {Promise<{ elementId: string, dependsOn: object[], dependents: object[] }>}
   */
  async function listDependencies(rawId) {
    const id = validateElementId(rawId);
    const result = await runRead((tx) => repository.listDependencies(tx, id));
    if (!result) throw new NotFoundError(M.ELEMENT_NOT_FOUND);
    return result;
  }

  // ------------------------------------------------------------ CONNECTED_TO

  /**
   * Crea la conexión entre dos elementos activos. El orden de la petición no
   * importa: se busca un duplicado sin dirección (409) y se almacena del UUID
   * menor al mayor. La respuesta usa la perspectiva de la petición, nunca la
   * dirección almacenada.
   * @returns {Promise<{ elementId: string, connectedElementId: string }>}
   */
  async function createConnection(actor, rawElementId, body) {
    const { elementId, connectedElementId } = validateCreateConnectionInput(rawElementId, body);
    const { lowId, highId } = canonicalConnectionPair(elementId, connectedElementId);

    return runWrite(async (tx, audit) => {
      const state = await readExistingPair(tx, elementId, connectedElementId, M.CONNECTED_NOT_FOUND);
      assertCanRelate(state.firstStatus, M.ELEMENT_INACTIVE_CONNECTION);
      assertCanRelate(state.secondStatus, M.CONNECTED_INACTIVE);

      const exists = await repository.connectionExists(tx, lowId, highId);
      if (exists === true) throw new ConflictError(M.CONNECTION_EXISTS);
      if (exists !== false) throw new ConflictError(M.STATE_CHANGED);

      const created = await repository.createConnection(tx, lowId, highId);
      if (!created) throw new ConflictError(M.STATE_CHANGED);
      audit.record({ action: 'connection.created', resourceType: 'Connection', resourceId: connectionResourceId(elementId, connectedElementId) });
      return { elementId, connectedElementId };
    }, { audit: actor });
  }

  /** Elimina la conexión, en cualquier orden y aunque algún elemento esté inactivo (6.15). */
  async function deleteConnection(actor, rawElementId, rawOtherId, body) {
    const { elementId, connectedElementId } = validateConnectionPair(rawElementId, rawOtherId);
    validateEmptyBody(body);

    await runWrite(async (tx, audit) => {
      await readExistingPair(tx, elementId, connectedElementId, M.CONNECTED_NOT_FOUND);
      const deleted = await repository.deleteConnection(tx, elementId, connectedElementId);
      if (!(deleted > 0)) throw new NotFoundError(M.CONNECTION_NOT_FOUND);
      audit.record({ action: 'connection.deleted', resourceType: 'Connection', resourceId: connectionResourceId(elementId, connectedElementId) });
    }, { audit: actor });
  }

  /**
   * Elementos conectados, sin dirección, incluidos los inactivos.
   * @returns {Promise<{ elementId: string, connections: object[] }>}
   */
  async function listConnections(rawId) {
    const id = validateElementId(rawId);
    const result = await runRead((tx) => repository.listConnections(tx, id));
    if (!result) throw new NotFoundError(M.ELEMENT_NOT_FOUND);
    return result;
  }

  return bindActor(
    { listDependencies, listConnections },
    { createDependency, deleteDependency, createConnection, deleteConnection },
  );
}
