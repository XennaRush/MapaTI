import { clearCookieOptions, cookieNames, loginCookieOptions, readCookie, sessionCookieOptions } from '../auth/cookies.js';
import { createSecureRouter, publicAccess } from '../security/authorize.js';

/**
 * Rutas de autenticación (/auth), fuera de /api. Se sirven en el mismo origen
 * que el frontend (proxy de Vite en desarrollo, proxy inverso en producción).
 *
 * - GET  /auth/login?returnTo=/ruta  -> 302 al authorization endpoint (o a /login?error=…).
 * - GET  /auth/callback              -> 302 a la ruta de regreso con la cookie de sesión (o a /login?error=…).
 * - POST /auth/logout                -> 200 { status: 'ok', data: { logoutUrl } }. Exige Origin
 *                                       (requireSameOrigin, montado en create-app.js).
 *
 * Las redirecciones internas son rutas relativas: el navegador las resuelve
 * en el origen de la aplicación.
 */
export function createAuthRouter(authService, { secureCookies }) {
  const router = createSecureRouter();
  const { session: SESSION_COOKIE, login: LOGIN_COOKIE } = cookieNames(secureCookies);

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const toLogin = (res, reason) => res.redirect(302, `/login?error=${encodeURIComponent(reason)}`);

  router.get('/login', publicAccess, async (req, res) => {
    const result = await authService.startLogin(req.query.returnTo);
    if (result.kind !== 'redirect') {
      toLogin(res, result.reason);
      return;
    }
    res.cookie(LOGIN_COOKIE, result.transactionId, loginCookieOptions(secureCookies));
    res.redirect(302, result.url);
  });

  router.get('/callback', publicAccess, async (req, res) => {
    const transactionId = readCookie(req, LOGIN_COOKIE);
    // La cookie de la transacción se borra siempre: un solo uso.
    res.clearCookie(LOGIN_COOKIE, clearCookieOptions(secureCookies));
    const query = new URL(req.originalUrl, 'http://callback.invalid').search;
    const result = await authService.completeLogin({
      transactionId,
      query,
      previousSessionId: readCookie(req, SESSION_COOKIE),
    });
    if (result.kind !== 'session') {
      toLogin(res, result.reason);
      return;
    }
    res.cookie(SESSION_COOKIE, result.sessionId, sessionCookieOptions(secureCookies));
    res.redirect(302, result.returnTo);
  });

  router.post('/logout', publicAccess, async (req, res) => {
    const { logoutUrl } = await authService.logout(readCookie(req, SESSION_COOKIE));
    res.clearCookie(SESSION_COOKIE, clearCookieOptions(secureCookies));
    res.json({ status: 'ok', data: { logoutUrl } });
  });

  return router;
}
