/**
 * Defensa CSRF por origen (complementa SameSite=Lax, no lo sustituye).
 *
 * Para métodos que pueden modificar datos (todo lo que no es GET, HEAD ni
 * OPTIONS), la cabecera Origin debe ser EXACTAMENTE el origen configurado de
 * la aplicación (FRONTEND_ORIGIN). Sin Origin, o con otro valor: 403.
 * No se usan Host ni X-Forwarded-Host, que puede fijar el cliente.
 */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const ORIGIN_REJECTED_MESSAGE = 'Origen de la solicitud no permitido.';

export function createRequireSameOrigin(appOrigin) {
  const expected = new URL(appOrigin).origin;
  return function requireSameOrigin(req, res, next) {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }
    if (req.headers.origin !== expected) {
      res.status(403).json({ status: 'error', code: 'ORIGIN_REJECTED', message: ORIGIN_REJECTED_MESSAGE });
      return;
    }
    next();
  };
}
