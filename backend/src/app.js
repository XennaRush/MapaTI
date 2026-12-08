import { LoginTransactionStore } from './auth/login-transactions.js';
import { createOidcClient } from './auth/oidc-client.js';
import { SessionStore } from './auth/session-store.js';
import { checkConnection, getDatabaseName, getDriver } from './config/neo4j.js';
import { env } from './config/env.js';
import { createApp } from './create-app.js';
import { writeQueue } from './infrastructure/write-queue.js';
import { createAuditService } from './services/audit.service.js';
import { createAuthService } from './services/auth.service.js';
import { createDashboardService } from './services/dashboard.service.js';
import { createElementService } from './services/element.service.js';
import { createImpactService } from './services/impact.service.js';
import { createIncidentService } from './services/incident.service.js';
import { createRelationshipService } from './services/relationship.service.js';
import { createTechnicianService } from './services/technician.service.js';
import { createUserAccountService } from './services/user-account.service.js';

// Servicios construidos con el driver compartido y la MISMA cola global de
// escritura: las escrituras de elementos, relaciones, incidentes, técnicos y
// cuentas de usuario se serializan juntas.
const openSession = () => getDriver().session({ database: getDatabaseName() });

const services = {
  element: createElementService({ openSession, writeQueue }),
  relationship: createRelationshipService({ openSession, writeQueue }),
  incident: createIncidentService({ openSession, writeQueue }),
  technician: createTechnicianService({ openSession, writeQueue }),
  // El análisis de impacto (modelo v0.3, 7.8) y el panel operativo son lecturas: sin cola de escritura.
  impact: createImpactService({ openSession }),
  dashboard: createDashboardService({ openSession }),
  audit: createAuditService({ openSession, writeQueue }),
};

const accountService = createUserAccountService({ openSession, writeQueue });

/** Almacén de sesiones del proceso (en memoria). server.js arranca y detiene su limpieza periódica. */
export const sessionStore = new SessionStore();

if (!env.auth.configured) {
  // Solo nombres de variables, nunca valores.
  const detail = [...env.auth.missing.map((name) => `falta ${name}`), ...env.auth.problems].join('; ');
  console.warn(`[auth] Proveedor OIDC no configurado (${detail}). El inicio de sesión no está disponible.`);
}

const authService = createAuthService({
  oidcClient: env.auth.configured ? createOidcClient(env.auth) : null,
  accountService,
  sessionStore,
  loginTransactions: new LoginTransactionStore(),
});

const app = createApp({
  frontendOrigin: env.frontendOrigin,
  secureCookies: env.auth.configured ? env.auth.secureCookies : env.nodeEnv === 'production',
  services,
  auth: { authService, sessionStore, accountService },
  checkConnection,
});

export default app;
