import neo4j from 'neo4j-driver';

/**
 * Acceso a datos de Technician (modelo v0.3, 3.3, 6.1, 6.13 y 6.14). Cada
 * función recibe una transacción ya abierta (`tx`) y solo ejecuta Cypher de
 * texto fijo y parametrizado. Ninguna consulta toca relaciones: las
 * ASSIGNED_TO las gestiona el repositorio de incidentes.
 */

/**
 * Registra el técnico de forma idempotente respecto a su `id` (generado por el
 * servicio fuera de la función transaccional). Un reintento tras un resultado
 * ambiguo encuentra el nodo y lo devuelve sin modificarlo (sin ON MATCH SET).
 * `active` es siempre true al registrarlo: solo cambia con desactivar o
 * reactivar (6.13). specialty y email solo se almacenan si vienen en $optional.
 */
const CREATE_TECHNICIAN = `
MERGE (t:Technician {id: $id})
  ON CREATE SET
    t.name = $name,
    t.active = true,
    t += $optional
RETURN t
`;

/**
 * ¿Usa otro técnico este email? (6.1). Excluye el propio id para que el
 * reintento de un registro ya confirmado no se detecte como duplicado.
 * El email llega normalizado (minúsculas, sin espacios), igual que se almacena.
 */
const EMAIL_IN_USE = `
RETURN EXISTS {
  MATCH (t:Technician {email: $email})
  WHERE t.id <> $id
} AS inUse
`;

const FIND_TECHNICIAN_BY_ID = `
MATCH (t:Technician {id: $id})
RETURN t
`;

/**
 * Filtro común del listado. Cada filtro se desactiva con su parámetro a null.
 * La búsqueda es sobre name (CONTAINS literal, toLower en ambos lados); nunca
 * sobre email, que es un dato personal.
 */
const LIST_FILTER = `
MATCH (t:Technician)
WHERE ($active IS NULL OR t.active = $active)
  AND ($search IS NULL OR toLower(t.name) CONTAINS toLower($search))
`;

const COUNT_TECHNICIANS = `${LIST_FILTER}RETURN count(t) AS total
`;

const SORT_KEYS = Object.freeze({
  name: ['toLower(t.name)', 't.name'],
});
const SORT_DIRECTIONS = Object.freeze({ asc: 'ASC', desc: 'DESC' });

function buildListQuery(sortBy, sortOrder) {
  const direction = SORT_DIRECTIONS[sortOrder];
  const keys = [...SORT_KEYS[sortBy].map((key) => `${key} ${direction}`), 't.id ASC'];
  return `${LIST_FILTER}RETURN t
ORDER BY ${keys.join(', ')}
SKIP $skip
LIMIT $limit
`;
}

/** Variantes fijas del listado, generadas al cargar el módulo. Clave: `${sortBy}:${sortOrder}`. */
const LIST_TECHNICIANS = Object.freeze(Object.fromEntries(
  Object.keys(SORT_KEYS).flatMap((sortBy) =>
    Object.keys(SORT_DIRECTIONS).map((sortOrder) => [`${sortBy}:${sortOrder}`, buildListQuery(sortBy, sortOrder)])),
));

/**
 * Edición de name, specialty y email (6.12). $changes solo contiene campos
 * editables (la validación lo garantiza). En `SET t += $changes`, una clave con
 * valor null ELIMINA la propiedad (specialty o email), sin almacenar null; las
 * claves omitidas no se tocan. No toca active ni relaciones (sus ASSIGNED_TO
 * se conservan). Technician no tiene fechas en el modelo v0.3: no hay
 * updatedAt que actualizar. Sin filas: no existe (MATCH, nunca crea nodos).
 */
const UPDATE_TECHNICIAN = `
MATCH (t:Technician {id: $id})
SET t += $changes
RETURN t
`;

/** Valor de `active` leído dentro de la transacción. Sin filas: no existe. */
const GET_TECHNICIAN_ACTIVE = `
MATCH (t:Technician {id: $id})
RETURN t.active AS active
`;

/**
 * Transiciones de 6.13, protegidas por el valor de origen. Solo cambia
 * `active`: sus ASSIGNED_TO se conservan. Sin filas: el valor cambió.
 */
const DEACTIVATE_TECHNICIAN = `
MATCH (t:Technician {id: $id})
WHERE t.active = true
SET t.active = false
RETURN t
`;

const REACTIVATE_TECHNICIAN = `
MATCH (t:Technician {id: $id})
WHERE t.active = false
SET t.active = true
RETURN t
`;

/** Texto exacto de las consultas, expuesto para que las pruebas lo inspeccionen. */
export const TECHNICIAN_QUERIES = Object.freeze({
  CREATE_TECHNICIAN,
  EMAIL_IN_USE,
  FIND_TECHNICIAN_BY_ID,
  COUNT_TECHNICIANS,
  LIST_TECHNICIANS,
  UPDATE_TECHNICIAN,
  GET_TECHNICIAN_ACTIVE,
  DEACTIVATE_TECHNICIAN,
  REACTIVATE_TECHNICIAN,
});

function toNumber(value) {
  return neo4j.isInt(value) ? value.toNumber() : value;
}

/** Nodo del driver -> objeto plano: solo propiedades del modelo; opcionales ausentes omitidas. */
export function toTechnician(node) {
  const p = node.properties;
  const technician = { id: p.id, name: p.name };
  if (p.specialty !== undefined) technician.specialty = p.specialty;
  if (p.email !== undefined) technician.email = p.email;
  technician.active = p.active;
  return technician;
}

function firstOrNull(result) {
  return result.records.length > 0 ? toTechnician(result.records[0].get('t')) : null;
}

/** @returns {Promise<object>} el técnico registrado. */
export async function createTechnician(tx, { id, name, optional }) {
  return firstOrNull(await tx.run(CREATE_TECHNICIAN, { id, name, optional }));
}

/** @returns {Promise<boolean>} */
export async function emailInUse(tx, email, excludeId) {
  const result = await tx.run(EMAIL_IN_USE, { email, id: excludeId });
  return result.records[0].get('inUse') === true;
}

/** @returns {Promise<object|null>} */
export async function findTechnicianById(tx, id) {
  return firstOrNull(await tx.run(FIND_TECHNICIAN_BY_ID, { id }));
}

function filterParams({ active = null, search = null }) {
  return { active, search };
}

/** @returns {Promise<number>} */
export async function countTechnicians(tx, filters) {
  const result = await tx.run(COUNT_TECHNICIANS, filterParams(filters));
  return toNumber(result.records[0].get('total'));
}

/** Página en orden determinista; SKIP/LIMIT como enteros de Neo4j. */
export async function listTechnicians(tx, { sortBy, sortOrder, skip, limit, ...filters }) {
  const query = LIST_TECHNICIANS[`${sortBy}:${sortOrder}`];
  if (!query) {
    throw new Error('Criterio de ordenación no soportado.');
  }
  const result = await tx.run(query, {
    ...filterParams(filters),
    skip: neo4j.int(skip),
    limit: neo4j.int(limit),
  });
  return result.records.map((record) => toTechnician(record.get('t')));
}

/**
 * @param {{ name?: string, specialty?: string|null, email?: string|null }} changes
 *   null en specialty o email significa eliminar la propiedad.
 * @returns {Promise<object|null>} el técnico actualizado, o null si no existe.
 */
export async function updateTechnician(tx, id, changes) {
  return firstOrNull(await tx.run(UPDATE_TECHNICIAN, { id, changes }));
}

/** @returns {Promise<{ active: unknown }|null>} null si no existe. */
export async function getTechnicianActive(tx, id) {
  const result = await tx.run(GET_TECHNICIAN_ACTIVE, { id });
  return result.records.length > 0 ? { active: result.records[0].get('active') } : null;
}

/** @returns {Promise<object|null>} el técnico desactivado, o null si no estaba activo. */
export async function deactivateTechnician(tx, id) {
  return firstOrNull(await tx.run(DEACTIVATE_TECHNICIAN, { id }));
}

/** @returns {Promise<object|null>} el técnico reactivado, o null si no estaba inactivo. */
export async function reactivateTechnician(tx, id) {
  return firstOrNull(await tx.run(REACTIVATE_TECHNICIAN, { id }));
}
