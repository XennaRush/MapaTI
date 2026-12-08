import { Router } from 'express';

import { hasPermission, isKnownPermission, isKnownRole } from './policy.js';

/**
 * Autorización centralizada (RBAC V1, permissions-matrix-v1.md, §5).
 *
 * - `authorize(permission, { resource })` se declara en el registro de cada
 *   ruta, ANTES del manejador: `router.post('/', authorize('elements:write'), handler)`.
 *   Usa la identidad que ya validó requireAuthenticated (`req.user`, con el rol
 *   leído de la UserAccount en Neo4j). El manejador no sabe de roles.
 * - `authenticated()` declara rutas abiertas a cualquier cuenta autenticada con
 *   un rol conocido (GET /api/me). `publicAccess` declara rutas públicas a
 *   propósito (/auth, liveness).
 * - Denegación por defecto:
 *   1. `createSecureRouter()` (todos los routers de /api) antepone una
 *      denegación (403) a cualquier ruta cuyo primer manejador no sea una
 *      política declarada, y lo registra al arrancar;
 *   2. un permiso desconocido o un rol desconocido no conceden nada (403);
 *   3. una prueba recorre las rutas de la aplicación y exige una política en
 *      cada una (test/app/authorization.test.js).
 * - 403 se decide antes de leer el recurso: no revela si existe.
 *
 * Intentos de escritura denegados: si el método modifica datos y la respuesta
 * es 403, se registra un AuditEvent `authz.denied` (`outcome: 'denied'`) en una
 * transacción propia, mediante `req.app.locals.recordDeniedAccess`. Fallo
 * abierto: si el registro falla, la respuesta sigue siendo 403 y solo queda una
 * advertencia técnica sin datos sensibles. Ni 401, ni 400, ni 404, ni 409, ni
 * las lecturas denegadas se registran.
 */

export const AUTHORIZATION = Symbol.for('mapati.authorization');

export const FORBIDDEN_MESSAGE = 'No tiene permiso para realizar esta operación.';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function forbid(res) {
  res.status(403).json({ status: 'error', code: 'FORBIDDEN', message: FORBIDDEN_MESSAGE });
}

function mark(middleware, policy) {
  Object.defineProperty(middleware, AUTHORIZATION, { value: Object.freeze(policy) });
  return middleware;
}

/** Registra el intento de escritura denegado. Nunca lanza ni cambia la respuesta. */
async function recordDenied(req, resource) {
  if (SAFE_METHODS.has(req.method)) return;
  const recorder = req.app?.locals?.recordDeniedAccess;
  if (typeof recorder !== 'function') return;
  let resourceId = null;
  try {
    resourceId = resource?.id ? resource.id(req) ?? null : null;
  } catch {
    resourceId = null;
  }
  try {
    await recorder({
      actorId: req.user.id,
      requestId: req.requestId,
      resourceType: resource?.type ?? null,
      resourceId,
    });
  } catch (error) {
    console.warn(`[authz] No se pudo registrar el intento denegado (${error?.code ?? error?.name ?? 'Error'}).`);
  }
}

/**
 * @param {string} permission Permiso de policy.js.
 * @param {{ resource?: { type: string, id?: (req) => string|null } }} [options]
 *   Recurso del evento `authz.denied`. `id` solo debe devolver identificadores
 *   que ya estén en la ruta (nunca del cuerpo); null si el recurso no existe todavía.
 */
export function authorize(permission, { resource } = {}) {
  const known = isKnownPermission(permission);
  if (!known) {
    // Error de programación: falla de forma segura (siempre 403).
    console.error('[authz] Permiso desconocido en la declaración de una ruta. La ruta se deniega.');
  }
  return mark(async function authorizeRequest(req, res, next) {
    if (known && req.user && hasPermission(req.user.role, permission)) {
      next();
      return;
    }
    if (req.user) await recordDenied(req, resource);
    forbid(res);
  }, { kind: 'permission', permission, known });
}

/** Cualquier cuenta autenticada con un rol conocido (p. ej. GET /api/me). */
export function authenticated() {
  return mark(function requireKnownRole(req, res, next) {
    if (req.user && isKnownRole(req.user.role)) {
      next();
      return;
    }
    forbid(res);
  }, { kind: 'authenticated' });
}

/** Ruta pública a propósito (autenticación y liveness). No hace nada: solo declara la política. */
export const publicAccess = mark(function publicRoute(req, res, next) {
  next();
}, { kind: 'public' });

/** Manejador que antepone createSecureRouter a una ruta sin política: siempre 403. */
const denyUndeclared = mark(function denyUndeclaredRoute(req, res) {
  forbid(res);
}, { kind: 'undeclared' });

const ROUTE_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'all'];

/**
 * Router de Express que exige una política declarada como PRIMER manejador de
 * cada ruta. Sin ella, la ruta se registra precedida de una denegación (403)
 * y se avisa en el registro: una ruta nueva sin permiso falla cerrada.
 */
export function createSecureRouter(options) {
  const router = Router(options);
  for (const method of ROUTE_METHODS) {
    const original = router[method].bind(router);
    router[method] = (path, ...handlers) => {
      if (!handlers[0]?.[AUTHORIZATION]) {
        console.error(`[authz] Ruta sin política declarada (${method.toUpperCase()} ${path}): se deniega siempre.`);
        return original(path, denyUndeclared, ...handlers);
      }
      return original(path, ...handlers);
    };
  }
  // router.route(path) no se usa en MapaTI (y Express lo usa internamente en
  // get/post/…, así que no se puede bloquear): la prueba de cobertura detecta
  // cualquier ruta registrada sin política.
  return router;
}

/** Política declarada en un manejador (para las pruebas de cobertura). */
export function policyOf(handler) {
  return handler?.[AUTHORIZATION] ?? null;
}
