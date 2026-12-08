import app, { sessionStore } from './app.js';
import { env } from './config/env.js';
import { closeDriver } from './config/neo4j.js';

// Limpieza periódica de sesiones caducadas (temporizador unref).
sessionStore.startCleanup();

const server = app.listen(env.port, () => {
  console.log(`[server] MapaTI API escuchando en el puerto ${env.port} (${env.nodeEnv})`);
});

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] Señal ${signal} recibida. Cerrando...`);

  // Evita que un cierre bloqueado deje el proceso colgado.
  const forceExit = setTimeout(() => {
    console.error('[server] Cierre forzado por tiempo de espera.');
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  sessionStore.stopCleanup();
  try {
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    console.log('[server] Servidor HTTP cerrado.');
    await closeDriver();
    console.log('[server] Driver de Neo4j cerrado.');
    process.exit(0);
  } catch (error) {
    console.error(`[server] Error durante el cierre: ${error.name}`);
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
