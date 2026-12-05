import neo4j from 'neo4j-driver';

/**
 * Acceso a datos de Element. Cada función recibe una transacción ya abierta
 * (`tx`) y solo ejecuta Cypher parametrizado: nunca concatena datos.
 */

/**
 * Crea el nodo de forma idempotente respecto a su `id`.
 *
 * El id lo genera el servicio una vez, fuera de la función transaccional. Si
 * executeWrite repite la transacción tras un resultado ambiguo (el primer
 * intento se confirmó pero la confirmación no llegó), el MERGE encuentra el
 * nodo ya creado y lo devuelve tal cual: no crea un duplicado ni provoca un
 * error de unicidad. No hay ON MATCH SET, así que un reintento nunca modifica
 * el elemento existente.
 *
 * Al crear: `status` es siempre 'active' y las fechas se generan en la propia
 * consulta con datetime() (DateTime nativo, UTC en AuraDB). Un único `now`
 * garantiza que updatedAt coincida con createdAt (3.1). Las propiedades
 * opcionales ausentes no van en $optional y no se almacenan.
 *
 * La restricción element_id_unique respalda el MERGE (6.1); la cola global
 * evita que dos escrituras se ejecuten a la vez (6.9).
 */
const CREATE_ELEMENT = `
WITH datetime() AS now
MERGE (e:Element {id: $id})
  ON CREATE SET
    e.name = $name,
    e.kind = $kind,
    e.status = 'active',
    e.createdAt = now,
    e.updatedAt = now,
    e += $optional
RETURN e
`;

const FIND_ELEMENT_BY_ID = `
MATCH (e:Element {id: $id})
RETURN e
`;

/** Texto exacto de las consultas, expuesto para que las pruebas lo inspeccionen. */
export const ELEMENT_QUERIES = Object.freeze({
  CREATE_ELEMENT,
  FIND_ELEMENT_BY_ID,
});

function serializeDateTime(value) {
  return neo4j.isDateTime(value) ? value.toString() : null;
}

/**
 * Convierte el nodo del driver en un objeto plano para la API: solo las
 * propiedades del modelo, fechas como cadenas ISO 8601 y opcionales ausentes omitidas.
 */
export function toElement(node) {
  const p = node.properties;
  const element = {
    id: p.id,
    name: p.name,
    kind: p.kind,
    status: p.status,
  };
  if (p.description !== undefined) element.description = p.description;
  if (p.location !== undefined) element.location = p.location;
  element.createdAt = serializeDateTime(p.createdAt);
  element.updatedAt = serializeDateTime(p.updatedAt);
  return element;
}

/** @returns {Promise<object>} el elemento creado. */
export async function createElement(tx, { id, name, kind, optional }) {
  const result = await tx.run(CREATE_ELEMENT, { id, name, kind, optional });
  return toElement(result.records[0].get('e'));
}

/** @returns {Promise<object|null>} el elemento o null si no existe. */
export async function findElementById(tx, id) {
  const result = await tx.run(FIND_ELEMENT_BY_ID, { id });
  return result.records.length > 0 ? toElement(result.records[0].get('e')) : null;
}
