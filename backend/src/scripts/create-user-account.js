/**
 * Punto de entrada de `npm run users:create`. Ver user-account-cli.js.
 *
 * Ejecutar SOLO con el backend detenido: el script usa su propia cola de
 * escritura, y dos procesos escribiendo a la vez eludirían la serialización
 * de la cola global (modelo v0.3, 6.9).
 */
// Carga backend/.env (sin imprimirlo) y valida las variables obligatorias.
import { env } from '../config/env.js';
import { runCreateUserAccount } from './user-account-cli.js';

const exitCode = await runCreateUserAccount({
  argv: process.argv.slice(2),
  issuer: process.env.AUTH0_ISSUER,
  async openService() {
    const { closeDriver, getDatabaseName, getDriver } = await import('../config/neo4j.js');
    const { WriteQueue } = await import('../infrastructure/write-queue.js');
    const { createUserAccountService } = await import('../services/user-account.service.js');
    const service = createUserAccountService({
      openSession: () => getDriver().session({ database: getDatabaseName() }),
      writeQueue: new WriteQueue(),
    });
    return { service, close: closeDriver };
  },
  // El backend en marcha responde a la liveness pública. Cualquier respuesta
  // HTTP cuenta como «en ejecución»; un fallo de conexión, como detenido.
  async isBackendRunning() {
    try {
      await fetch(`http://localhost:${env.port}/api/health`, { signal: AbortSignal.timeout(2000) });
      return true;
    } catch (e) {
      return e?.name === 'TimeoutError';
    }
  },
  log: (line) => console.log(line),
  error: (line) => console.error(line),
});

process.exitCode = exitCode;
