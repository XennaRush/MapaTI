import { ApiError, unexpectedResponse } from './client.js';

/**
 * Comprobaciones de salud (backend/src/routes/health.routes.js).
 *
 * - GET /api/health: 200 { status: 'ok', service, timestamp, uptimeSeconds }.
 * - GET /api/health/neo4j: 200 { status: 'ok', neo4j: 'connected', server, timestamp }
 *   o 503 { status: 'error', neo4j: 'unreachable', message, timestamp }.
 *
 * El 503 de Neo4j es un resultado esperado (backend en línea, base sin
 * conexión), así que se devuelve como estado, no como error.
 */

/** @returns {Promise<{ service: string, timestamp: string, uptimeSeconds: number }>} */
export async function getBackendHealth(client, { signal } = {}) {
  const body = await client.request('/api/health', { signal });
  if (body?.status !== 'ok' || typeof body.service !== 'string') throw unexpectedResponse();
  return { service: body.service, timestamp: body.timestamp, uptimeSeconds: body.uptimeSeconds };
}

/**
 * @returns {Promise<{ connected: boolean, server: string|null, message: string|null, timestamp: string|null }>}
 */
export async function getNeo4jHealth(client, { signal } = {}) {
  try {
    const body = await client.request('/api/health/neo4j', { signal });
    if (body?.status !== 'ok' || body.neo4j !== 'connected') throw unexpectedResponse();
    return { connected: true, server: typeof body.server === 'string' ? body.server : null, message: null, timestamp: body.timestamp ?? null };
  } catch (error) {
    if (error instanceof ApiError && error.status === 503 && error.body?.neo4j === 'unreachable') {
      return { connected: false, server: null, message: error.message, timestamp: error.body.timestamp ?? null };
    }
    throw error;
  }
}
