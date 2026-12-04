import { Router } from 'express';
import { checkConnection } from '../config/neo4j.js';

const router = Router();

router.get('/', (req, res) => {
  res.json({
    status: 'ok',
    service: 'mapati-backend',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
  });
});

router.get('/neo4j', async (req, res) => {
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

export default router;
