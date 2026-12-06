import neo4j from 'neo4j-driver';

/**
 * Acceso a datos de Incident, OCCURRED_ON y ASSIGNED_TO (modelo v0.3, 3.2,
 * 4.3, 4.4, 4.5, 6.10, 6.11 y 6.14). Cada función recibe una transacción ya
 * abierta (`tx`) y solo ejecuta Cypher de texto fijo y parametrizado: ningún
 * valor del usuario entra en el texto de una consulta.
 *
 * Las relaciones se recorren siempre en su dirección del modelo:
 *   (:Incident)-[:OCCURRED_ON]->(:Element)
 *   (:Incident)-[:ASSIGNED_TO]->(:Technician)
 */

/** Proyecciones públicas del elemento y del técnico asociados. */
const ELEMENT_SUMMARY = 'e { .id, .name, .kind, .status }';
const TECHNICIAN_SUMMARY = 't { .id, .name, .active }';

/**
 * Elemento y técnico de cada fila `i`, como listas (vacías si no hay relación).
 * collect() omite los null de OPTIONAL MATCH. Con datos íntegros cada lista
 * tiene como máximo un valor (OCCURRED_ON = 1, ASSIGNED_TO <= 1, 4.5); si hubiera
 * más por escrituras externas, la fila sigue siendo única (auditoría A6).
 */
const WITH_RELATED = `OPTIONAL MATCH (i)-[:OCCURRED_ON]->(e:Element)
WITH i, collect(${ELEMENT_SUMMARY}) AS elements
OPTIONAL MATCH (i)-[:ASSIGNED_TO]->(t:Technician)
WITH i, elements, collect(${TECHNICIAN_SUMMARY}) AS technicians
`;

/**
 * Crea el incidente y su OCCURRED_ON en una sola consulta (4.5), de forma
 * idempotente respecto a su `id`:
 * - MATCH del elemento: si no existe, no hay filas y no se crea nada (6.2). El
 *   elemento solo se lee; su estado no importa (6.6: se admiten incidentes
 *   sobre elementos inactivos como registro histórico).
 * - El id lo genera el servicio fuera de la función transaccional. Si
 *   executeWrite repite la transacción tras un resultado ambiguo, el MERGE del
 *   nodo lo encuentra (sin ON MATCH SET, no lo modifica) y el MERGE de la
 *   relación encuentra la OCCURRED_ON ya creada: no se duplica nada.
 * - status siempre 'open'; reportedAt = updatedAt = un único datetime() (3.2, 6.10).
 * - resolvedAt no se crea. description solo si viene en $optional.
 */
const CREATE_INCIDENT = `
MATCH (e:Element {id: $elementId})
WITH e, datetime() AS now
MERGE (i:Incident {id: $id})
  ON CREATE SET
    i.title = $title,
    i.severity = $severity,
    i.status = 'open',
    i.reportedAt = now,
    i.updatedAt = now,
    i += $optional
MERGE (i)-[:OCCURRED_ON]->(e)
RETURN i.id AS id
`;

/** Incidente con su elemento y su técnico. Sin filas: no existe. */
const FIND_INCIDENT_BY_ID = `
MATCH (i:Incident {id: $id})
${WITH_RELATED}RETURN i, elements, technicians
`;

/**
 * Filtro común del listado. Cada filtro se desactiva con su parámetro a null.
 * El filtro por elemento sigue OCCURRED_ON en su dirección. La búsqueda sobre
 * title usa CONTAINS (literal, nunca expresión regular) y toLower en ambos lados.
 */
const LIST_FILTER = `
MATCH (i:Incident)
WHERE ($status IS NULL OR i.status = $status)
  AND ($severity IS NULL OR i.severity = $severity)
  AND ($elementId IS NULL OR EXISTS { (i)-[:OCCURRED_ON]->(:Element {id: $elementId}) })
  AND ($search IS NULL OR toLower(i.title) CONTAINS toLower($search))
`;

const COUNT_INCIDENTS = `${LIST_FILTER}RETURN count(i) AS total
`;

/**
 * Claves de ordenación, constantes del código. severity y status se ordenan
 * por su rango (gravedad y ciclo de vida), no alfabéticamente. title compara
 * sin distinguir mayúsculas y usa el título original como segundo criterio.
 * El id (único) es siempre el desempate final, en sentido ascendente.
 */
const SEVERITY_RANK = "CASE i.severity WHEN 'low' THEN 1 WHEN 'medium' THEN 2 WHEN 'high' THEN 3 WHEN 'critical' THEN 4 END";
const STATUS_RANK = "CASE i.status WHEN 'open' THEN 1 WHEN 'in_progress' THEN 2 WHEN 'resolved' THEN 3 WHEN 'closed' THEN 4 END";
const SORT_KEYS = Object.freeze({
  reportedAt: ['i.reportedAt'],
  updatedAt: ['i.updatedAt'],
  title: ['toLower(i.title)', 'i.title'],
  severity: [SEVERITY_RANK],
  status: [STATUS_RANK],
});
const SORT_DIRECTIONS = Object.freeze({ asc: 'ASC', desc: 'DESC' });

/**
 * La página se ordena y recorta primero (WITH … SKIP/LIMIT) y después se leen
 * el elemento y el técnico de, como máximo, `limit` incidentes. Como collect()
 * agrupa, el RETURN repite el ORDER BY (sobre <= 100 filas) para garantizar el orden.
 */
function buildListQuery(sortBy, sortOrder) {
  const direction = SORT_DIRECTIONS[sortOrder];
  const orderBy = [...SORT_KEYS[sortBy].map((key) => `${key} ${direction}`), 'i.id ASC'].join(', ');
  return `${LIST_FILTER}WITH i
ORDER BY ${orderBy}
SKIP $skip
LIMIT $limit
${WITH_RELATED}RETURN i, elements, technicians
ORDER BY ${orderBy}
`;
}

/** Las diez variantes del listado (5 campos x 2 sentidos). Clave: `${sortBy}:${sortOrder}`. */
const LIST_INCIDENTS = Object.freeze(Object.fromEntries(
  Object.keys(SORT_KEYS).flatMap((sortBy) =>
    Object.keys(SORT_DIRECTIONS).map((sortOrder) => [`${sortBy}:${sortOrder}`, buildListQuery(sortBy, sortOrder)])),
));

/**
 * Incidentes de un elemento, siguiendo (Incident)-[:OCCURRED_ON]->(Element).
 * Filtros opcionales por status y severity. Orden estable: más recientes
 * primero y, después, id. collect() conserva el orden y omite el null de un
 * elemento sin incidentes. Sin filas: el elemento no existe.
 */
const LIST_ELEMENT_INCIDENTS = `
MATCH (e:Element {id: $elementId})
OPTIONAL MATCH (i:Incident)-[:OCCURRED_ON]->(e)
WHERE ($status IS NULL OR i.status = $status)
  AND ($severity IS NULL OR i.severity = $severity)
WITH e, i
ORDER BY i.reportedAt DESC, i.id ASC
RETURN e.id AS elementId, collect(i) AS incidents
`;

/**
 * Estado del incidente leído dentro de la transacción de escritura, antes de
 * decidir: status, técnicos asignados y relaciones (para la eliminación, 6.14).
 * Solo lectura. Sin filas: no existe.
 */
const GET_INCIDENT_STATE = `
MATCH (i:Incident {id: $id})
RETURN i.status AS status,
       [(i)-[:ASSIGNED_TO]->(t:Technician) | t.id] AS technicianIds,
       COUNT { (i)-[:OCCURRED_ON]->(:Element) } AS occurredOn,
       COUNT { (i)-[:ASSIGNED_TO]->(:Technician) } AS assignedTo,
       COUNT { (i)--() } AS relationships
`;

/**
 * Edición de title, description y severity (6.12), protegida por el estado:
 * solo en open o in_progress. En `SET i += $changes`, description: null elimina
 * la propiedad. Sin filas: el estado cambió o el incidente no existe.
 */
const UPDATE_INCIDENT = `
MATCH (i:Incident {id: $id})
WHERE i.status IN ['open', 'in_progress']
SET i += $changes, i.updatedAt = datetime()
RETURN i.id AS id
`;

/**
 * Transiciones del ciclo de vida (6.10), protegidas por el estado de origen.
 * Sin filas: el incidente no estaba en el estado de origen (o no existe).
 */
const START_INCIDENT = `
MATCH (i:Incident {id: $id})
WHERE i.status = 'open'
SET i.status = 'in_progress', i.updatedAt = datetime()
RETURN i.id AS id
`;

/** in_progress -> resolved: el servidor asigna resolvedAt (un único datetime()). */
const RESOLVE_INCIDENT = `
MATCH (i:Incident {id: $id})
WHERE i.status = 'in_progress'
WITH i, datetime() AS now
SET i.status = 'resolved', i.resolvedAt = now, i.updatedAt = now
RETURN i.id AS id
`;

/** resolved -> closed: resolvedAt se conserva sin cambios. */
const CLOSE_INCIDENT = `
MATCH (i:Incident {id: $id})
WHERE i.status = 'resolved'
SET i.status = 'closed', i.updatedAt = datetime()
RETURN i.id AS id
`;

/**
 * Asignación o reasignación (6.11, 4.5): elimina la ASSIGNED_TO anterior y crea
 * la nueva en la misma consulta. Defensa adicional en los WHERE: incidente open
 * o in_progress y técnico con active = true. Nunca crea un Technician: lo
 * localiza con MATCH (6.2). Sin filas: alguna condición dejó de cumplirse.
 */
const ASSIGN_TECHNICIAN = `
MATCH (i:Incident {id: $id})
WHERE i.status IN ['open', 'in_progress']
MATCH (t:Technician {id: $technicianId})
WHERE t.active = true
OPTIONAL MATCH (i)-[old:ASSIGNED_TO]->(:Technician)
DELETE old
WITH DISTINCT i, t
MERGE (i)-[:ASSIGNED_TO]->(t)
SET i.updatedAt = datetime()
RETURN i.id AS id
`;

/** Desasignación (6.11). Sin filas: no tenía técnico o el estado no lo permite. */
const UNASSIGN_TECHNICIAN = `
MATCH (i:Incident {id: $id})-[r:ASSIGNED_TO]->(:Technician)
WHERE i.status IN ['open', 'in_progress']
DELETE r
WITH DISTINCT i
SET i.updatedAt = datetime()
RETURN i.id AS id
`;

/** ¿Existe el técnico y está activo? Sin filas: no existe. Solo lectura. */
const GET_TECHNICIAN_STATE = `
MATCH (t:Technician {id: $technicianId})
RETURN t.active AS active
LIMIT 1
`;

/**
 * Eliminación física de un incidente open (6.14), sin DETACH DELETE: se borran
 * de forma explícita solo sus OCCURRED_ON y ASSIGNED_TO salientes y después el
 * nodo. Nunca el elemento ni el técnico. Guardas en el WHERE:
 * - status = 'open'.
 * - El incidente no tiene más relaciones que esas. Si tuviera otras (escrituras
 *   externas), no hay filas y no se borra nada: DELETE i nunca falla a medias.
 * Sin filas: no existe, ya no está open o tiene relaciones no previstas.
 */
const DELETE_INCIDENT = `
MATCH (i:Incident {id: $id})
WHERE i.status = 'open'
  AND COUNT { (i)--() } =
      COUNT { (i)-[:OCCURRED_ON]->(:Element) } + COUNT { (i)-[:ASSIGNED_TO]->(:Technician) }
OPTIONAL MATCH (i)-[r:OCCURRED_ON|ASSIGNED_TO]->()
WITH i, collect(r) AS relationships
FOREACH (rel IN relationships | DELETE rel)
DELETE i
RETURN size(relationships) AS deletedRelationships
`;

/** Texto exacto de las consultas, expuesto para que las pruebas lo inspeccionen. */
export const INCIDENT_QUERIES = Object.freeze({
  CREATE_INCIDENT,
  FIND_INCIDENT_BY_ID,
  COUNT_INCIDENTS,
  LIST_INCIDENTS,
  LIST_ELEMENT_INCIDENTS,
  GET_INCIDENT_STATE,
  UPDATE_INCIDENT,
  START_INCIDENT,
  RESOLVE_INCIDENT,
  CLOSE_INCIDENT,
  GET_TECHNICIAN_STATE,
  ASSIGN_TECHNICIAN,
  UNASSIGN_TECHNICIAN,
  DELETE_INCIDENT,
});

/** Acepta un Integer de Neo4j o un number (independiente de disableLosslessIntegers). */
function toNumber(value) {
  return neo4j.isInt(value) ? value.toNumber() : value;
}

function serializeDateTime(value) {
  return neo4j.isDateTime(value) ? value.toString() : null;
}

/**
 * Nodo del driver -> objeto plano para la API: solo las propiedades del modelo,
 * fechas en ISO 8601. description ausente se omite; resolvedAt es null hasta
 * que el incidente se resuelve.
 */
export function toIncident(node) {
  const p = node.properties;
  const incident = {
    id: p.id,
    title: p.title,
  };
  if (p.description !== undefined) incident.description = p.description;
  incident.severity = p.severity;
  incident.status = p.status;
  incident.reportedAt = serializeDateTime(p.reportedAt);
  incident.updatedAt = serializeDateTime(p.updatedAt);
  incident.resolvedAt = serializeDateTime(p.resolvedAt);
  return incident;
}

/** Resumen público de un mapa proyectado: solo las claves previstas, en orden fijo. */
function pick(map, keys) {
  if (!map) return null;
  return Object.fromEntries(keys.map((key) => [key, map[key] ?? null]));
}

/** Incidente con su elemento (OCCURRED_ON) y su técnico (ASSIGNED_TO) o null. */
function toIncidentDetail(record) {
  const elements = record.get('elements') ?? [];
  const technicians = record.get('technicians') ?? [];
  return {
    ...toIncident(record.get('i')),
    element: pick(elements[0], ['id', 'name', 'kind', 'status']),
    technician: pick(technicians[0], ['id', 'name', 'active']),
  };
}

/** @returns {Promise<string|null>} el id del incidente, o null si el elemento no existe. */
export async function createIncident(tx, { id, elementId, title, severity, optional }) {
  const result = await tx.run(CREATE_INCIDENT, { id, elementId, title, severity, optional });
  return result.records.length > 0 ? result.records[0].get('id') : null;
}

/** @returns {Promise<object|null>} el incidente con element y technician, o null si no existe. */
export async function findIncidentById(tx, id) {
  const result = await tx.run(FIND_INCIDENT_BY_ID, { id });
  return result.records.length > 0 ? toIncidentDetail(result.records[0]) : null;
}

function filterParams({ status = null, severity = null, elementId = null, search = null }) {
  return { status, severity, elementId, search };
}

/** @returns {Promise<number>} */
export async function countIncidents(tx, filters) {
  const result = await tx.run(COUNT_INCIDENTS, filterParams(filters));
  return toNumber(result.records[0].get('total'));
}

/**
 * Página de incidentes en orden determinista. skip y limit se envían como
 * enteros de Neo4j (SKIP/LIMIT exigen INTEGER; un number se enviaría como Float).
 * @returns {Promise<object[]>}
 */
export async function listIncidents(tx, { sortBy, sortOrder, skip, limit, ...filters }) {
  const query = LIST_INCIDENTS[`${sortBy}:${sortOrder}`];
  if (!query) {
    // Solo por un error de programación: la validación garantiza valores admitidos.
    throw new Error('Criterio de ordenación no soportado.');
  }
  const result = await tx.run(query, {
    ...filterParams(filters),
    skip: neo4j.int(skip),
    limit: neo4j.int(limit),
  });
  return result.records.map(toIncidentDetail);
}

/** @returns {Promise<object[]|null>} los incidentes del elemento, o null si el elemento no existe. */
export async function listElementIncidents(tx, elementId, { status = null, severity = null } = {}) {
  const result = await tx.run(LIST_ELEMENT_INCIDENTS, { elementId, status, severity });
  if (result.records.length === 0) return null;
  return result.records[0].get('incidents').map(toIncident);
}

/**
 * @returns {Promise<{ status: string, technicianIds: string[], occurredOn: number,
 *                     assignedTo: number, relationships: number }|null>} null si no existe.
 */
export async function getIncidentState(tx, id) {
  const result = await tx.run(GET_INCIDENT_STATE, { id });
  if (result.records.length === 0) return null;
  const record = result.records[0];
  return {
    status: record.get('status'),
    technicianIds: record.get('technicianIds') ?? [],
    occurredOn: toNumber(record.get('occurredOn')),
    assignedTo: toNumber(record.get('assignedTo')),
    relationships: toNumber(record.get('relationships')),
  };
}

/** @returns {Promise<{ active: unknown }|null>} null si el técnico no existe. */
export async function getTechnicianState(tx, technicianId) {
  const result = await tx.run(GET_TECHNICIAN_STATE, { technicianId });
  return result.records.length > 0 ? { active: result.records[0].get('active') } : null;
}

/** Ejecuta una escritura protegida; true si se aplicó (devolvió una fila). */
async function applied(tx, query, params) {
  const result = await tx.run(query, params);
  return result.records.length > 0;
}

export function updateIncident(tx, id, changes) {
  return applied(tx, UPDATE_INCIDENT, { id, changes });
}

/** Consultas de transición por operación (6.10). */
const TRANSITION_QUERIES = Object.freeze({
  start: START_INCIDENT,
  resolve: RESOLVE_INCIDENT,
  close: CLOSE_INCIDENT,
});

/** @param {'start'|'resolve'|'close'} transition */
export function transitionIncident(tx, id, transition) {
  const query = TRANSITION_QUERIES[transition];
  if (!query) throw new Error('Transición no soportada.');
  return applied(tx, query, { id });
}

export function assignTechnician(tx, id, technicianId) {
  return applied(tx, ASSIGN_TECHNICIAN, { id, technicianId });
}

export function unassignTechnician(tx, id) {
  return applied(tx, UNASSIGN_TECHNICIAN, { id });
}

/** @returns {Promise<number|null>} relaciones borradas, o null si no se eliminó el incidente. */
export async function deleteIncident(tx, id) {
  const result = await tx.run(DELETE_INCIDENT, { id });
  return result.records.length > 0 ? toNumber(result.records[0].get('deletedRelationships')) : null;
}
