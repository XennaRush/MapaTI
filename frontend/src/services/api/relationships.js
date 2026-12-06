import { unexpectedResponse } from './client.js';

/**
 * Endpoints de relaciones entre elementos (docs/arquitectura/api-relaciones.md).
 *
 * - DEPENDS_ON: (dependiente)-[:DEPENDS_ON]->(requerido). En la ruta, `:id` es
 *   siempre el dependiente.
 * - CONNECTED_TO: conectividad sin dirección. La API la trata como no dirigida:
 *   el orden de los dos elementos no tiene significado.
 *
 * Los listados no se paginan e incluyen vecinos inactivos. Las escrituras usan
 * el tiempo máximo de escritura del cliente y DELETE responde 204 sin cuerpo.
 */

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Vecino de un listado: exactamente { name, id, kind, status }. */
function isNeighbor(value) {
  return isObject(value) && typeof value.id === 'string' && typeof value.name === 'string'
    && typeof value.kind === 'string' && typeof value.status === 'string';
}

const isNeighborList = (value) => Array.isArray(value) && value.every(isNeighbor);
const path = (id, collection, otherId) => `/api/elements/${encodeURIComponent(id)}/${collection}${otherId === undefined ? '' : `/${encodeURIComponent(otherId)}`}`;

/**
 * GET /api/elements/:id/dependencies.
 * @returns {Promise<{ elementId: string, dependsOn: Neighbor[], dependents: Neighbor[] }>}
 *   dependsOn: lo que el elemento necesita; dependents: lo que lo necesita.
 */
export async function listDependencies(client, id, { signal } = {}) {
  const body = await client.request(path(id, 'dependencies'), { signal });
  const data = body?.data;
  if (!isObject(data) || typeof data.elementId !== 'string' || !isNeighborList(data.dependsOn) || !isNeighborList(data.dependents)) {
    throw unexpectedResponse();
  }
  return { elementId: data.elementId, dependsOn: data.dependsOn, dependents: data.dependents };
}

/**
 * GET /api/elements/:id/connections.
 * @returns {Promise<{ elementId: string, connections: Neighbor[] }>}
 */
export async function listConnections(client, id, { signal } = {}) {
  const body = await client.request(path(id, 'connections'), { signal });
  const data = body?.data;
  if (!isObject(data) || typeof data.elementId !== 'string' || !isNeighborList(data.connections)) {
    throw unexpectedResponse();
  }
  return { elementId: data.elementId, connections: data.connections };
}

/**
 * POST /api/elements/:dependentId/dependencies { requiredId } → 201
 * { dependentId, requiredId }: «dependiente depende de requerido».
 */
export async function createDependency(client, { dependentId, requiredId }) {
  const body = await client.request(path(dependentId, 'dependencies'), { method: 'POST', body: { requiredId } });
  const data = body?.data;
  if (!isObject(data) || typeof data.dependentId !== 'string' || typeof data.requiredId !== 'string') throw unexpectedResponse();
  return data;
}

/** DELETE /api/elements/:dependentId/dependencies/:requiredId → 204. Sin cuerpo. */
export async function deleteDependency(client, { dependentId, requiredId }) {
  await client.request(path(dependentId, 'dependencies', requiredId), { method: 'DELETE' });
}

/**
 * POST /api/elements/:elementId/connections { elementId: otherId } → 201
 * { elementId, connectedElementId } (perspectiva de la petición, no la
 * dirección almacenada).
 */
export async function createConnection(client, { elementId, otherId }) {
  const body = await client.request(path(elementId, 'connections'), { method: 'POST', body: { elementId: otherId } });
  const data = body?.data;
  if (!isObject(data) || typeof data.elementId !== 'string' || typeof data.connectedElementId !== 'string') throw unexpectedResponse();
  return data;
}

/** DELETE /api/elements/:elementId/connections/:otherId → 204. El orden es indiferente. */
export async function deleteConnection(client, { elementId, otherId }) {
  await client.request(path(elementId, 'connections', otherId), { method: 'DELETE' });
}

/** @typedef {{ id: string, name: string, kind: string, status: string }} Neighbor */
