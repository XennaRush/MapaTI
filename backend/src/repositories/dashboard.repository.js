import neo4j from 'neo4j-driver';

/**
 * Consultas del panel operativo (GET /api/dashboard/summary). SOLO LECTURA:
 * ninguna consulta contiene CREATE, MERGE, SET, DELETE ni REMOVE (una prueba
 * del repositorio lo comprueba).
 *
 * Reglas para no multiplicar filas:
 * - Cada consulta parte de UNA etiqueta (MATCH (e:Element), (i:Incident) o
 *   (t:Technician)) y agrega por sus propiedades: no hay MATCH independientes
 *   en la misma consulta (sin productos cartesianos).
 * - Las relaciones se consultan con EXISTS { … } (sí/no por nodo) o, en la
 *   carga de técnicos, con count(DISTINCT i): una relación repetida entre el
 *   mismo incidente y técnico no cuenta dos veces.
 * - Los listados (recientes y carga) se ordenan con desempate por id y se
 *   recortan con LIMIT 5 ANTES de leer el elemento y el técnico de cada fila.
 *
 * Los valores de estado activos (open, in_progress) llegan como parámetro.
 * Las agrupaciones devuelven los valores tal como están almacenados; el
 * servicio los clasifica según los catálogos del modelo v0.3.
 */

/** Límite de los dos listados del panel (incidentes recientes y carga de técnicos). */
export const DASHBOARD_LIST_LIMIT = 5;

/** Elementos agrupados por tipo y estado. Grafo vacío: sin filas. */
const ELEMENT_COUNTS = `
MATCH (e:Element)
RETURN e.kind AS kind, e.status AS status, count(e) AS total
`;

/**
 * Incidentes agrupados por estado y severidad, con cuántos de cada grupo no
 * tienen técnico asignado (ninguna (Incident)-[:ASSIGNED_TO]->(Technician)).
 */
const INCIDENT_COUNTS = `
MATCH (i:Incident)
RETURN i.status AS status, i.severity AS severity, count(i) AS total,
       count(CASE WHEN NOT EXISTS { (i)-[:ASSIGNED_TO]->(:Technician) } THEN 1 END) AS unassigned
`;

/**
 * Los cinco incidentes más recientes: reportedAt descendente y, a igual
 * fecha, id ascendente (determinista). Se recorta antes de leer el elemento
 * (OCCURRED_ON) y el técnico (ASSIGNED_TO), solo id y name de cada uno.
 */
const RECENT_INCIDENTS = `
MATCH (i:Incident)
WITH i
ORDER BY i.reportedAt DESC, i.id ASC
LIMIT ${DASHBOARD_LIST_LIMIT}
RETURN i.id AS id, i.title AS title, i.status AS status, i.severity AS severity, i.reportedAt AS reportedAt,
       [(i)-[:OCCURRED_ON]->(e:Element) | e { .id, .name }] AS elements,
       [(i)-[:ASSIGNED_TO]->(t:Technician) | t { .id, .name }] AS technicians
ORDER BY i.reportedAt DESC, i.id ASC
`;

/**
 * Técnicos agrupados por `active`, con cuántos tienen al menos un incidente
 * activo asignado (también los inactivos: desactivar no elimina asignaciones).
 */
const TECHNICIAN_COUNTS = `
MATCH (t:Technician)
RETURN t.active AS active, count(t) AS total,
       count(CASE WHEN EXISTS {
         MATCH (i:Incident)-[:ASSIGNED_TO]->(t)
         WHERE i.status IN $activeStatuses
       } THEN 1 END) AS withActiveIncidents
`;

/**
 * Carga: técnicos (activos o no) con incidentes activos asignados, como
 * máximo cinco. Orden: más incidentes activos, nombre (sin distinguir
 * mayúsculas y después el original) e id. Solo id, name y active.
 */
const TECHNICIAN_WORKLOAD = `
MATCH (i:Incident)-[:ASSIGNED_TO]->(t:Technician)
WHERE i.status IN $activeStatuses
WITH t, count(DISTINCT i) AS activeIncidents
ORDER BY activeIncidents DESC, toLower(t.name) ASC, t.name ASC, t.id ASC
LIMIT ${DASHBOARD_LIST_LIMIT}
RETURN t.id AS id, t.name AS name, t.active AS active, activeIncidents
ORDER BY activeIncidents DESC, toLower(t.name) ASC, t.name ASC, t.id ASC
`;

export const DASHBOARD_QUERIES = Object.freeze({
  ELEMENT_COUNTS,
  INCIDENT_COUNTS,
  RECENT_INCIDENTS,
  TECHNICIAN_COUNTS,
  TECHNICIAN_WORKLOAD,
});

/** Acepta un Integer de Neo4j o un number (independiente de disableLosslessIntegers). */
function toNumber(value) {
  return neo4j.isInt(value) ? value.toNumber() : value;
}

function serializeDateTime(value) {
  return neo4j.isDateTime(value) ? value.toString() : null;
}

/** Resumen público de un mapa proyectado: solo id y name. */
function pickIdName(map) {
  return map ? { id: map.id ?? null, name: map.name ?? null } : null;
}

const rowsOf = (result, columns) => result.records.map((record) =>
  Object.fromEntries(columns.map(([key, convert]) => [key, convert ? convert(record.get(key)) : record.get(key)])));

/** @returns {Promise<{ kind: unknown, status: unknown, total: number }[]>} */
export async function countElements(tx) {
  return rowsOf(await tx.run(ELEMENT_COUNTS), [['kind'], ['status'], ['total', toNumber]]);
}

/** @returns {Promise<{ status: unknown, severity: unknown, total: number, unassigned: number }[]>} */
export async function countIncidents(tx) {
  return rowsOf(await tx.run(INCIDENT_COUNTS), [['status'], ['severity'], ['total', toNumber], ['unassigned', toNumber]]);
}

/** @returns {Promise<object[]>} como máximo DASHBOARD_LIST_LIMIT incidentes, sin email. */
export async function findRecentIncidents(tx) {
  const result = await tx.run(RECENT_INCIDENTS);
  return result.records.map((record) => ({
    id: record.get('id'),
    title: record.get('title'),
    status: record.get('status'),
    severity: record.get('severity'),
    reportedAt: serializeDateTime(record.get('reportedAt')),
    element: pickIdName((record.get('elements') ?? [])[0]),
    technician: pickIdName((record.get('technicians') ?? [])[0]),
  }));
}

/** @returns {Promise<{ active: unknown, total: number, withActiveIncidents: number }[]>} */
export async function countTechnicians(tx, { activeStatuses }) {
  return rowsOf(await tx.run(TECHNICIAN_COUNTS, { activeStatuses }), [['active'], ['total', toNumber], ['withActiveIncidents', toNumber]]);
}

/** @returns {Promise<{ id: string, name: string, active: unknown, activeIncidents: number }[]>} */
export async function findTechnicianWorkload(tx, { activeStatuses }) {
  return rowsOf(await tx.run(TECHNICIAN_WORKLOAD, { activeStatuses }), [['id'], ['name'], ['active'], ['activeIncidents', toNumber]]);
}
