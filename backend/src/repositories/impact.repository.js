import neo4j from 'neo4j-driver';

/**
 * Acceso a datos del análisis de impacto (modelo v0.3, secciones 7 y 8).
 *
 * Las tres consultas son de SOLO LECTURA, con texto fijo: el id del elemento
 * que falla (F) llega siempre como parámetro ($elementId). Solo recorren
 * DEPENDS_ON, nunca CONNECTED_TO, OCCURRED_ON ni ASSIGNED_TO.
 *
 * Dirección (4.1): (dependiente)-[:DEPENDS_ON]->(requerido). Los afectados son
 * los nodos desde los que existe una ruta de DEPENDS_ON que llega a F: desde F,
 * equivale a recorrer las dependencias en sentido inverso (7.1). La dirección
 * almacenada no se modifica.
 */

/** Límite de profundidad del modelo (7.4). Coincide con `*1..10` y `*11` de las consultas. */
export const IMPACT_DEPTH_LIMIT = 10;

/** Comprobación previa de existencia y estado de F (7.6). Sin filas: no existe. */
const GET_ELEMENT_STATUS = `
MATCH (e:Element {id: $elementId})
RETURN e.status AS status
`;

/**
 * Consulta principal (8.1). Todas las rutas de 1 a 10 saltos hasta F en las
 * que TODOS los nodos, F y el dependiente incluidos, están activos (7.3); por
 * cada dependiente se conserva la distancia mínima (7.2). Respecto al texto del
 * modelo solo se añade `id` como desempate final del orden, porque `name` no
 * es único (8.1).
 */
const FIND_AFFECTED = `
MATCH path =
  (dependent:Element)-[:DEPENDS_ON*1..10]->
  (failed:Element {id: $elementId})
WHERE all(n IN nodes(path) WHERE n.status = 'active')
WITH dependent, min(length(path)) AS depth
RETURN
  dependent.id AS id,
  dependent.name AS name,
  dependent.kind AS kind,
  depth AS depth,
  CASE WHEN depth = 1 THEN 'direct' ELSE 'indirect' END AS impactType
ORDER BY depth, name, id
`;

/**
 * Detección de truncamiento (7.5), el texto propuesto por el modelo: existe un
 * elemento activo X con distancia mínima activa exactamente 11 hasta F.
 * 1. ruta de exactamente 11 saltos de X a F;
 * 2. todos sus nodos activos;
 * 3. X no alcanza F por ninguna ruta activa de 1 a 10 saltos.
 * No basta cualquier ruta de 11 saltos (falso positivo corregido en v0.3). No
 * se usa la variante con $withinLimitIds.
 */
const DETECT_TRUNCATION = `
MATCH (failed:Element {id: $elementId})
RETURN EXISTS {
  MATCH path = (candidate:Element)-[:DEPENDS_ON*11]->(failed)
  WHERE all(n IN nodes(path) WHERE n.status = 'active')
    AND NOT EXISTS {
      MATCH shorter = (candidate)-[:DEPENDS_ON*1..10]->(failed)
      WHERE all(m IN nodes(shorter) WHERE m.status = 'active')
    }
} AS truncated
`;

export const IMPACT_QUERIES = Object.freeze({
  GET_ELEMENT_STATUS,
  FIND_AFFECTED,
  DETECT_TRUNCATION,
});

/** Error interno: el resultado de Neo4j no tiene la forma esperada. Responde 500. */
export class ImpactResultError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ImpactResultError';
  }
}

function toNumber(value) {
  return neo4j.isInt(value) ? value.toNumber() : value;
}

/**
 * Profundidad de un afectado: entero seguro entre 1 y el límite. Un Integer de
 * Neo4j fuera del rango seguro de JavaScript se rechaza en lugar de redondearse.
 */
function toDepth(value) {
  if (neo4j.isInt(value) && !neo4j.integer.inSafeRange(value)) {
    throw new ImpactResultError('Profundidad fuera del rango seguro en el resultado del análisis.');
  }
  const depth = toNumber(value);
  if (!Number.isSafeInteger(depth) || depth < 1 || depth > IMPACT_DEPTH_LIMIT) {
    throw new ImpactResultError('Profundidad no válida en el resultado del análisis.');
  }
  return depth;
}

/** Fila de la consulta principal -> elemento afectado del contrato. */
export function toAffected(record) {
  const depth = toDepth(record.get('depth'));
  const impactType = record.get('impactType');
  const expected = depth === 1 ? 'direct' : 'indirect';
  if (impactType !== expected) {
    throw new ImpactResultError('Clasificación de impacto incoherente con la profundidad.');
  }
  const id = record.get('id');
  if (typeof id !== 'string') {
    throw new ImpactResultError('Elemento afectado sin identificador.');
  }
  return {
    id,
    name: record.get('name'),
    kind: record.get('kind'),
    depth,
    impactType,
  };
}

/**
 * @returns {Promise<{ status: unknown } | null>} null si F no existe.
 */
export async function getElementStatus(tx, elementId) {
  const result = await tx.run(GET_ELEMENT_STATUS, { elementId });
  if (result.records.length === 0) return null;
  return { status: result.records[0].get('status') };
}

/** Afectados con 1 <= d(X) <= 10, en el orden de la consulta. */
export async function findAffected(tx, elementId) {
  const result = await tx.run(FIND_AFFECTED, { elementId });
  return result.records.map(toAffected);
}

/**
 * @returns {Promise<boolean>} Solo un booleano real; cualquier otra respuesta
 *   es un error (nunca se presenta como resultado completo un truncamiento desconocido).
 */
export async function detectTruncation(tx, elementId) {
  const result = await tx.run(DETECT_TRUNCATION, { elementId });
  if (result.records.length === 0) {
    throw new ImpactResultError('La detección de truncamiento no devolvió resultado.');
  }
  const truncated = result.records[0].get('truncated');
  if (typeof truncated !== 'boolean') {
    throw new ImpactResultError('La detección de truncamiento devolvió un valor no booleano.');
  }
  return truncated;
}
