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

/**
 * Filtro común del listado. Texto fijo: cada filtro se desactiva con su
 * parámetro a null, así que ningún valor del usuario entra en el texto Cypher.
 * La búsqueda usa CONTAINS (comparación literal, nunca expresión regular) y
 * toLower en ambos lados para aplicar las mismas reglas Unicode. No ignora acentos.
 */
const LIST_FILTER = `
MATCH (e:Element)
WHERE ($kind IS NULL OR e.kind = $kind)
  AND ($status IS NULL OR e.status = $status)
  AND ($search IS NULL OR toLower(e.name) CONTAINS toLower($search))
`;

const COUNT_ELEMENTS = `${LIST_FILTER}RETURN count(e) AS total
`;

/**
 * Claves de ordenación por campo, constantes del código. `name` compara sin
 * distinguir mayúsculas y usa el nombre original como segundo criterio.
 * El id (único) es siempre el desempate final, en sentido ascendente.
 */
const SORT_KEYS = Object.freeze({
  name: ['toLower(e.name)', 'e.name'],
  kind: ['e.kind'],
  status: ['e.status'],
  createdAt: ['e.createdAt'],
  updatedAt: ['e.updatedAt'],
});
const SORT_DIRECTIONS = Object.freeze({ asc: 'ASC', desc: 'DESC' });

function buildListQuery(sortBy, sortOrder) {
  const direction = SORT_DIRECTIONS[sortOrder];
  const keys = [...SORT_KEYS[sortBy].map((key) => `${key} ${direction}`), 'e.id ASC'];
  return `${LIST_FILTER}RETURN e
ORDER BY ${keys.join(', ')}
SKIP $skip
LIMIT $limit
`;
}

/**
 * Las diez variantes del listado (5 campos x 2 sentidos), generadas una sola vez
 * al cargar el módulo a partir de constantes. Clave: `${sortBy}:${sortOrder}`.
 */
const LIST_ELEMENTS = Object.freeze(Object.fromEntries(
  Object.keys(SORT_KEYS).flatMap((sortBy) =>
    Object.keys(SORT_DIRECTIONS).map((sortOrder) => [`${sortBy}:${sortOrder}`, buildListQuery(sortBy, sortOrder)])),
));

/**
 * Edición de propiedades (6.12). $changes solo contiene propiedades editables
 * (la validación lo garantiza). En `SET e += $changes`, una clave con valor null
 * ELIMINA la propiedad: así se borran description y location sin almacenar null.
 * No toca status, createdAt ni relaciones; updatedAt se genera con datetime().
 */
const UPDATE_ELEMENT = `
MATCH (e:Element {id: $id})
SET e += $changes, e.updatedAt = datetime()
RETURN e
`;

/**
 * Estado previo a la desactivación, leído dentro de la transacción de escritura
 * (6.13): status e incidentes pendientes (open o in_progress) asociados mediante
 * OCCURRED_ON. Solo lectura: los incidentes no se modifican.
 */
const GET_DEACTIVATION_STATE = `
MATCH (e:Element {id: $id})
RETURN e.status AS status,
       COUNT {
         (i:Incident)-[:OCCURRED_ON]->(e)
         WHERE i.status IN ['open', 'in_progress']
       } AS pendingIncidents
`;

/**
 * Estado previo a la reactivación (6.13): status, pertenencia a un ciclo de
 * DEPENDS_ON (sin límite de longitud ni filtro de estado, 6.3) y relaciones
 * conservadas. CONNECTED_TO se cuenta sin dirección. Solo lectura.
 */
const GET_REACTIVATION_STATE = `
MATCH (e:Element {id: $id})
RETURN e.status AS status,
       EXISTS { MATCH (e)-[:DEPENDS_ON*1..]->(e) } AS inCycle,
       COUNT { (e)-[:DEPENDS_ON]->() } AS dependsOnOutgoing,
       COUNT { ()-[:DEPENDS_ON]->(e) } AS dependsOnIncoming,
       COUNT { (e)-[:CONNECTED_TO]-() } AS connectedTo
`;

/**
 * Transiciones protegidas (6.13). El WHERE sobre el estado de origen impide
 * aplicar la transición si el estado cambió después de leerlo: sin filas, no se
 * escribe nada. Solo cambian status y updatedAt; las relaciones se conservan.
 */
const DEACTIVATE_ELEMENT = `
MATCH (e:Element {id: $id})
WHERE e.status = 'active'
SET e.status = 'inactive', e.updatedAt = datetime()
RETURN e
`;

const REACTIVATE_ELEMENT = `
MATCH (e:Element {id: $id})
WHERE e.status = 'inactive'
SET e.status = 'active', e.updatedAt = datetime()
RETURN e
`;

/** Texto exacto de las consultas, expuesto para que las pruebas lo inspeccionen. */
export const ELEMENT_QUERIES = Object.freeze({
  CREATE_ELEMENT,
  FIND_ELEMENT_BY_ID,
  COUNT_ELEMENTS,
  LIST_ELEMENTS,
  UPDATE_ELEMENT,
  GET_DEACTIVATION_STATE,
  GET_REACTIVATION_STATE,
  DEACTIVATE_ELEMENT,
  REACTIVATE_ELEMENT,
});

/** Acepta un Integer de Neo4j o un number (independiente de disableLosslessIntegers). */
function toNumber(value) {
  return neo4j.isInt(value) ? value.toNumber() : value;
}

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

/** Parámetros de filtro: un filtro ausente se envía como null. */
function filterParams({ kind = null, status = null, search = null }) {
  return { kind, status, search };
}

/**
 * Cuenta los elementos que cumplen los filtros.
 * @returns {Promise<number>}
 */
export async function countElements(tx, filters) {
  const result = await tx.run(COUNT_ELEMENTS, filterParams(filters));
  return toNumber(result.records[0].get('total'));
}

/**
 * Devuelve una página de elementos que cumplen los filtros, en orden determinista.
 * skip y limit se envían como enteros de Neo4j: el driver enviaría un number
 * de JavaScript como Float, y SKIP/LIMIT exigen INTEGER.
 * @returns {Promise<object[]>}
 */
export async function listElements(tx, { sortBy, sortOrder, skip, limit, ...filters }) {
  const query = LIST_ELEMENTS[`${sortBy}:${sortOrder}`];
  if (!query) {
    // Solo ocurre por un error de programación: la validación garantiza valores admitidos.
    throw new Error('Criterio de ordenación no soportado.');
  }
  const result = await tx.run(query, {
    ...filterParams(filters),
    skip: neo4j.int(skip),
    limit: neo4j.int(limit),
  });
  return result.records.map((record) => toElement(record.get('e')));
}

/** Primer nodo `e` del resultado serializado, o null si la consulta no devolvió filas. */
function firstElementOrNull(result) {
  return result.records.length > 0 ? toElement(result.records[0].get('e')) : null;
}

/**
 * Aplica la edición. $changes llega ya validado: solo name, kind, description o
 * location; null en un opcional significa eliminarlo.
 * @returns {Promise<object|null>} el elemento actualizado o null si no existe.
 */
export async function updateElement(tx, id, changes) {
  return firstElementOrNull(await tx.run(UPDATE_ELEMENT, { id, changes }));
}

/** @returns {Promise<{ status: string, pendingIncidents: number }|null>} null si no existe. */
export async function getDeactivationState(tx, id) {
  const result = await tx.run(GET_DEACTIVATION_STATE, { id });
  if (result.records.length === 0) return null;
  const record = result.records[0];
  return {
    status: record.get('status'),
    pendingIncidents: toNumber(record.get('pendingIncidents')),
  };
}

/**
 * @returns {Promise<{ status: string, inCycle: boolean, dependsOnOutgoing: number,
 *                     dependsOnIncoming: number, connectedTo: number }|null>} null si no existe.
 */
export async function getReactivationState(tx, id) {
  const result = await tx.run(GET_REACTIVATION_STATE, { id });
  if (result.records.length === 0) return null;
  const record = result.records[0];
  return {
    status: record.get('status'),
    inCycle: record.get('inCycle'),
    dependsOnOutgoing: toNumber(record.get('dependsOnOutgoing')),
    dependsOnIncoming: toNumber(record.get('dependsOnIncoming')),
    connectedTo: toNumber(record.get('connectedTo')),
  };
}

/** @returns {Promise<object|null>} el elemento desactivado, o null si no estaba 'active' (o no existe). */
export async function deactivateElement(tx, id) {
  return firstElementOrNull(await tx.run(DEACTIVATE_ELEMENT, { id }));
}

/** @returns {Promise<object|null>} el elemento reactivado, o null si no estaba 'inactive' (o no existe). */
export async function reactivateElement(tx, id) {
  return firstElementOrNull(await tx.run(REACTIVATE_ELEMENT, { id }));
}
