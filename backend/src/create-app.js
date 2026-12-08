import express from 'express';
import cors from 'cors';
import helmet from 'helmet';

import { createRequireAuthenticated } from './middleware/authenticate.js';
import { requestId } from './middleware/request-id.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { createRequireSameOrigin } from './middleware/same-origin.js';
import { createAuditRouter } from './routes/audit.routes.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createDashboardRouter } from './routes/dashboard.routes.js';
import { createElementsRouter } from './routes/elements.routes.js';
import { createNeo4jHealthRouter, createPublicHealthRouter } from './routes/health.routes.js';
import { createImpactRouter } from './routes/impact.routes.js';
import { createElementIncidentsRouter, createIncidentsRouter } from './routes/incidents.routes.js';
import { createMeRouter } from './routes/me.routes.js';
import { createRelationshipsRouter } from './routes/relationships.routes.js';
import { createTechniciansRouter } from './routes/technicians.routes.js';

/**
 * Construye la aplicación Express con dependencias inyectadas (app.js pasa las
 * reales; las pruebas, dobles). Orden de montaje, deliberado:
 *
 * 1. Cabeceras (helmet) y CORS (solo desarrollo con herramientas de otro origen:
 *    la aplicación es de mismo origen y NO depende de CORS para protegerse).
 * 2. requireSameOrigin en /api y /auth: los métodos que modifican exigen Origin
 *    igual a FRONTEND_ORIGIN.
 * 3. /auth (login, callback, logout): públicas por naturaleza.
 * 4. GET /api/health: única excepción pública de /api (liveness mínima).
 * 5. requireAuthenticated para TODO lo demás bajo /api (GET /api/health/neo4j,
 *    sondeado automáticamente por el frontend, exige sesión pero no renueva la
 *    inactividad), montado ANTES que
 *    cualquier router de datos: una ruta nueva bajo /api queda protegida por
 *    defecto, y una ruta inexistente sin sesión responde 401 (no revela si existe).
 * 6. Routers de datos, /api/me, /api/health/neo4j y /api/audit-events.
 *
 * Authentication Foundation, RBAC V1 y Audit Trail V1 están implementados:
 * cada ruta declara su política (authorize(permiso), authenticated() o
 * publicAccess) en un router seguro con denegación por defecto
 * (security/authorize.js, permisos en security/policy.js); las escrituras
 * correctas registran su AuditEvent en la misma transacción (runWrite) y las
 * escrituras denegadas con 403 registran authz.denied (recordDeniedAccess).
 */
/** Comprobaciones automáticas que no cuentan como actividad del usuario (ruta relativa a /api). */
function isPassiveRequest(req) {
  return req.method === 'GET' && req.path === '/health/neo4j';
}

export function createApp({ frontendOrigin, secureCookies, services, auth, checkConnection }) {
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(requestId);
  app.use(cors({ origin: frontendOrigin }));
  app.use(['/api', '/auth'], createRequireSameOrigin(frontendOrigin));
  app.use(express.json({ limit: '100kb' }));

  // Intentos de escritura denegados (403) -> AuditEvent `authz.denied`, en su
  // propia transacción y con fallo abierto (security/authorize.js).
  app.locals.recordDeniedAccess = services.audit
    ? (attempt) => services.audit.recordDenied(attempt)
    : null;

  app.use('/auth', createAuthRouter(auth.authService, { secureCookies }));

  app.use('/api/health', createPublicHealthRouter());
  app.use('/api', createRequireAuthenticated({
    sessionStore: auth.sessionStore,
    accountService: auth.accountService,
    secureCookies,
    isPassive: isPassiveRequest,
  }));

  app.use('/api/me', createMeRouter());
  app.use('/api/health/neo4j', createNeo4jHealthRouter(checkConnection));
  app.use('/api/elements', createElementsRouter(services.element));
  app.use('/api/elements', createRelationshipsRouter(services.relationship));
  app.use('/api/elements', createElementIncidentsRouter(services.incident));
  app.use('/api/elements', createImpactRouter(services.impact));
  app.use('/api/incidents', createIncidentsRouter(services.incident));
  app.use('/api/technicians', createTechniciansRouter(services.technician));
  app.use('/api/dashboard', createDashboardRouter(services.dashboard));
  app.use('/api/audit-events', createAuditRouter(services.audit));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
