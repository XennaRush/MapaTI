import { unexpectedResponse } from '../../services/api/client.js';
import { listConnections, listDependencies } from '../../services/api/relationships.js';

/**
 * Claves de TanStack Query del explorador. Una vecindad por elemento:
 * dependencias y conexiones juntas, para que una expansión sea todo o nada.
 */
export const graphKeys = Object.freeze({
  all: ['graph'],
  neighborhood: (id) => ['graph', 'neighborhood', id],
});

/**
 * Vecindad de un elemento: GET /api/elements/:id/dependencies y
 * GET /api/elements/:id/connections EN PARALELO, a través del cliente central
 * (las funciones de services/api/relationships.js validan la forma de cada
 * respuesta). Si cualquiera falla, la promesa se rechaza: nunca se devuelve
 * un resultado parcial. También se rechaza si una respuesta corresponde a
 * otro elemento.
 * @returns {Promise<{ elementId: string, dependsOn: object[], dependents: object[], connections: object[] }>}
 */
export async function fetchNeighborhood(client, id, { signal } = {}) {
  const [dependencies, connections] = await Promise.all([
    listDependencies(client, id, { signal }),
    listConnections(client, id, { signal }),
  ]);
  const expected = String(id).toLowerCase();
  if (dependencies.elementId.toLowerCase() !== expected || connections.elementId.toLowerCase() !== expected) {
    throw unexpectedResponse();
  }
  return {
    elementId: expected,
    dependsOn: dependencies.dependsOn,
    dependents: dependencies.dependents,
    connections: connections.connections,
  };
}
