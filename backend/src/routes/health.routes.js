import { authorize, createSecureRouter, publicAccess } from '../security/authorize.js';

/**
 * Comprobaciones de salud.
 *
 * - GET /api/health (PÚBLICA): liveness mínima { status: 'ok', service, timestamp }.
 *   No revela versión, configuración, tiempo de ejecución ni datos de conexión.
 * - GET /api/health/neo4j (AUTENTICADA, montada detrás de requireAuthenticated):
 *   conectividad con Neo4j y agente del servidor.
 */
export function createPublicHealthRouter() {
  const router = createSecureRouter();
  router.get('/', publicAccess, (req, res) => {
    res.json({ status: 'ok', service: 'mapati-backend', timestamp: new Date().toISOString() });
  });
  return router;
}

/** @param {() => Promise<{ agent: string }>} checkConnection */
export function createNeo4jHealthRouter(checkConnection) {
  const router = createSecureRouter();
  router.get('/', authorize('system:health'), async (req, res) => {
    try {
      const info = await checkConnection();
      res.json({
        status: 'ok',
        neo4j: 'connected',
        server: info.agent,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      // Se registra solo el código de error; el mensaje del driver podría incluir el host.
      console.error(`[health] Fallo de conexión con Neo4j (${error.code ?? error.name})`);
      res.status(503).json({
        status: 'error',
        neo4j: 'unreachable',
        message: 'No fue posible conectar con la base de datos.',
        timestamp: new Date().toISOString(),
      });
    }
  });
  return router;
}
