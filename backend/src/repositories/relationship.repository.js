import neo4j from 'neo4j-driver';

/**
 * Acceso a datos de las relaciones entre elementos: DEPENDS_ON y CONNECTED_TO
 * (modelo v0.3, secciones 4.1, 4.2, 6.2 a 6.7 y 6.15).
 *
 * Cada función recibe una transacción ya abierta (`tx`). Todas las consultas
 * son textos fijos con etiquetas y tipos de relación explícitos; los valores
 * del usuario solo llegan como parámetros. Las relaciones no tienen
 * propiedades (4) y ninguna consulta crea ni modifica propiedades de nodos.
 * Los nodos se localizan con MATCH, nunca con MERGE ni CREATE (6.2).
 */

/**
 * Existencia y estado de dos elementos, en una sola fila aunque falte alguno.
 * Sirve a las dos relaciones: `first` es el elemento de la ruta y `second`, el otro.
 */
const GET_PAIR_STATE = `
OPTIONAL MATCH (first:Element {id: $firstId})
OPTIONAL MATCH (second:Element {id: $secondId})
RETURN first IS NOT NULL AS firstExists,
       first.status AS firstStatus,
       second IS NOT NULL AS secondExists,
       second.status AS secondStatus
`;

// ---------------------------------------------------------------- DEPENDS_ON
// Dirección (4.1): (dependiente)-[:DEPENDS_ON]->(requerido).
// $fromId es siempre el dependiente y $toId, el requerido, como en el modelo (6.3).

/** ¿Existe ya la dependencia fromId -> toId? (6.4) */
const DEPENDENCY_EXISTS = `
MATCH (a:Element {id: $fromId})
MATCH (b:Element {id: $toId})
RETURN EXISTS { MATCH (a)-[:DEPENDS_ON]->(b) } AS alreadyExists
`;

/**
 * Comprobación de ciclos del modelo (6.3), sin cambios: la nueva relación
 * a -> b cerraría un ciclo si b ya llega a a. Sin límite de longitud y sin
 * filtrar por estado: un ciclo que pase por elementos inactivos sigue siendo
 * un ciclo y reaparecería al reactivarlos.
 */
const WOULD_CREATE_CYCLE = `
MATCH (a:Element {id: $fromId})
MATCH (b:Element {id: $toId})
RETURN EXISTS {
  MATCH (b)-[:DEPENDS_ON*1..]->(a)
} AS wouldCreateCycle
`;

/**
 * Crea la dependencia (6.4: MERGE solo sobre la relación). La condición de
 * estado es una defensa adicional: sin filas, no se escribe nada.
 */
const CREATE_DEPENDENCY = `
MATCH (a:Element {id: $fromId})
MATCH (b:Element {id: $toId})
WHERE a.status = 'active' AND b.status = 'active'
MERGE (a)-[:DEPENDS_ON]->(b)
RETURN a.id AS dependentId, b.id AS requiredId
`;

/** Elimina la dependencia fromId -> toId, sin exigir elementos activos (6.15). */
const DELETE_DEPENDENCY = `
MATCH (a:Element {id: $fromId})-[r:DEPENDS_ON]->(b:Element {id: $toId})
DELETE r
RETURN count(r) AS deleted
`;

/**
 * Dependencias de un elemento, en ambos sentidos, incluidos los vecinos
 * inactivos. Orden estable: nombre sin distinguir mayúsculas y, después, id.
 * collect() conserva el orden de las filas que recibe. Sin filas: el elemento no existe.
 */
const LIST_DEPENDENCIES = `
MATCH (e:Element {id: $id})
OPTIONAL MATCH (e)-[:DEPENDS_ON]->(required:Element)
WITH e, required
ORDER BY toLower(required.name), required.id
WITH e, collect(required { .id, .name, .kind, .status }) AS dependsOn
OPTIONAL MATCH (dependent:Element)-[:DEPENDS_ON]->(e)
WITH e, dependsOn, dependent
ORDER BY toLower(dependent.name), dependent.id
RETURN e.id AS elementId,
       dependsOn,
       collect(dependent { .id, .name, .kind, .status }) AS dependents
`;

// -------------------------------------------------------------- CONNECTED_TO
// Conceptualmente no dirigida (4.2). Se almacena del UUID menor ($lowId) al
// mayor ($highId); el servicio calcula ese orden. Las lecturas, la
// comprobación de duplicados y la eliminación usan el patrón sin dirección.

/** ¿Existe ya una conexión entre los dos elementos, en cualquier dirección? (6.7) */
const CONNECTION_EXISTS = `
MATCH (a:Element {id: $lowId})
MATCH (b:Element {id: $highId})
RETURN EXISTS { MATCH (a)-[:CONNECTED_TO]-(b) } AS alreadyExists
`;

/** Crea la conexión en dirección canónica (4.2), con defensa adicional de estado. */
const CREATE_CONNECTION = `
MATCH (low:Element {id: $lowId})
MATCH (high:Element {id: $highId})
WHERE low.status = 'active' AND high.status = 'active'
MERGE (low)-[:CONNECTED_TO]->(high)
RETURN low.id AS lowId, high.id AS highId
`;

/** Elimina la conexión sin importar la dirección almacenada (6.15). */
const DELETE_CONNECTION = `
MATCH (a:Element {id: $elementId})-[r:CONNECTED_TO]-(b:Element {id: $otherId})
DELETE r
RETURN count(r) AS deleted
`;

/** Conexiones de un elemento, sin dirección, incluidos los vecinos inactivos. */
const LIST_CONNECTIONS = `
MATCH (e:Element {id: $id})
OPTIONAL MATCH (e)-[:CONNECTED_TO]-(neighbor:Element)
WITH e, neighbor
ORDER BY toLower(neighbor.name), neighbor.id
RETURN e.id AS elementId,
       collect(neighbor { .id, .name, .kind, .status }) AS connections
`;

/** Texto exacto de las consultas, expuesto para que las pruebas lo inspeccionen. */
export const RELATIONSHIP_QUERIES = Object.freeze({
  GET_PAIR_STATE,
  DEPENDENCY_EXISTS,
  WOULD_CREATE_CYCLE,
  CREATE_DEPENDENCY,
  DELETE_DEPENDENCY,
  LIST_DEPENDENCIES,
  CONNECTION_EXISTS,
  CREATE_CONNECTION,
  DELETE_CONNECTION,
  LIST_CONNECTIONS,
});

/** Acepta un Integer de Neo4j o un number (independiente de disableLosslessIntegers). */
function toNumber(value) {
  return neo4j.isInt(value) ? value.toNumber() : value;
}

/** Valor de una columna de la primera fila, o undefined si no hay filas. */
function firstValue(result, column) {
  return result.records.length > 0 ? result.records[0].get(column) : undefined;
}

/**
 * @returns {Promise<{ firstExists: boolean, firstStatus: string|null,
 *                     secondExists: boolean, secondStatus: string|null }>}
 */
export async function getPairState(tx, firstId, secondId) {
  const result = await tx.run(GET_PAIR_STATE, { firstId, secondId });
  const record = result.records[0];
  return {
    firstExists: record.get('firstExists'),
    firstStatus: record.get('firstStatus'),
    secondExists: record.get('secondExists'),
    secondStatus: record.get('secondStatus'),
  };
}

/** @returns {Promise<boolean|undefined>} undefined si alguno de los nodos ya no existe. */
export async function dependencyExists(tx, dependentId, requiredId) {
  return firstValue(await tx.run(DEPENDENCY_EXISTS, { fromId: dependentId, toId: requiredId }), 'alreadyExists');
}

/**
 * @returns {Promise<unknown>} el valor tal como lo devuelve la base (se espera un
 *   boolean); undefined si no hubo filas. El servicio solo continúa con `false`.
 */
export async function wouldCreateCycle(tx, dependentId, requiredId) {
  return firstValue(await tx.run(WOULD_CREATE_CYCLE, { fromId: dependentId, toId: requiredId }), 'wouldCreateCycle');
}

/** @returns {Promise<{ dependentId: string, requiredId: string }|null>} null sin filas. */
export async function createDependency(tx, dependentId, requiredId) {
  const result = await tx.run(CREATE_DEPENDENCY, { fromId: dependentId, toId: requiredId });
  if (result.records.length === 0) return null;
  const record = result.records[0];
  return { dependentId: record.get('dependentId'), requiredId: record.get('requiredId') };
}

/** @returns {Promise<number>} relaciones eliminadas. */
export async function deleteDependency(tx, dependentId, requiredId) {
  return toNumber(firstValue(await tx.run(DELETE_DEPENDENCY, { fromId: dependentId, toId: requiredId }), 'deleted') ?? 0);
}

/** @returns {Promise<{ elementId: string, dependsOn: object[], dependents: object[] }|null>} */
export async function listDependencies(tx, id) {
  const result = await tx.run(LIST_DEPENDENCIES, { id });
  if (result.records.length === 0) return null;
  const record = result.records[0];
  return {
    elementId: record.get('elementId'),
    dependsOn: record.get('dependsOn'),
    dependents: record.get('dependents'),
  };
}

/** @returns {Promise<boolean|undefined>} undefined si alguno de los nodos ya no existe. */
export async function connectionExists(tx, lowId, highId) {
  return firstValue(await tx.run(CONNECTION_EXISTS, { lowId, highId }), 'alreadyExists');
}

/** @returns {Promise<{ lowId: string, highId: string }|null>} null sin filas. */
export async function createConnection(tx, lowId, highId) {
  const result = await tx.run(CREATE_CONNECTION, { lowId, highId });
  if (result.records.length === 0) return null;
  const record = result.records[0];
  return { lowId: record.get('lowId'), highId: record.get('highId') };
}

/** @returns {Promise<number>} relaciones eliminadas. */
export async function deleteConnection(tx, elementId, otherId) {
  return toNumber(firstValue(await tx.run(DELETE_CONNECTION, { elementId, otherId }), 'deleted') ?? 0);
}

/** @returns {Promise<{ elementId: string, connections: object[] }|null>} */
export async function listConnections(tx, id) {
  const result = await tx.run(LIST_CONNECTIONS, { id });
  if (result.records.length === 0) return null;
  const record = result.records[0];
  return { elementId: record.get('elementId'), connections: record.get('connections') };
}
