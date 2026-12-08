/**
 * Configuración de autenticación OIDC (Auth0, aplicación Regular Web
 * Application confidencial). Función pura: recibe las variables de entorno y
 * devuelve la configuración validada; no lee process.env ni hace E/S.
 *
 * Variables:
 * - AUTH0_ISSUER: emisor OIDC, p. ej. https://<tenant>.auth0.com/ (con barra final,
 *   igual que el claim `iss` de Auth0).
 * - AUTH0_CLIENT_ID, AUTH0_CLIENT_SECRET: credenciales de la aplicación.
 * - AUTH0_CALLBACK_URL: URL de retorno registrada en Auth0. Debe estar en el
 *   MISMO origen que el frontend (FRONTEND_ORIGIN, que hace de APP_ORIGIN):
 *   en desarrollo http://localhost:5173/auth/callback, a través del proxy de Vite.
 *
 * Política:
 * - Desarrollo y pruebas: si faltan variables, `configured: false` y el backend
 *   arranca; las rutas /auth informan de que el proveedor no está configurado.
 * - Producción (NODE_ENV=production): cualquier variable ausente o inválida
 *   impide el arranque (lanza un error con los NOMBRES, nunca los valores).
 */

export const AUTH_ENV_VARS = Object.freeze(['AUTH0_ISSUER', 'AUTH0_CLIENT_ID', 'AUTH0_CLIENT_SECRET', 'AUTH0_CALLBACK_URL']);

/** Ruta del frontend a la que vuelve Auth0 tras cerrar la sesión (fija, no elegible por el usuario). */
export const POST_LOGOUT_PATH = '/login';

/** Ámbitos mínimos: identidad (`sub`) y nombre visible. No se solicita email. */
export const OIDC_SCOPE = 'openid profile';

function parseUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/**
 * @param {Record<string, string|undefined>} source Variables de entorno.
 * @param {{ nodeEnv: string, appOrigin: string }} context
 * @returns {{ configured: false, missing: string[], problems: string[] } |
 *   { configured: true, issuer: URL, clientId: string, clientSecret: string,
 *     callbackUrl: URL, postLogoutRedirectUrl: string, secureCookies: boolean }}
 */
export function loadAuthConfig(source, { nodeEnv, appOrigin }) {
  const production = nodeEnv === 'production';
  const read = (key) => source[key]?.trim() || '';
  const missing = AUTH_ENV_VARS.filter((key) => !read(key));
  const problems = [];

  const origin = parseUrl(appOrigin);
  if (!origin || origin.origin !== appOrigin.replace(/\/+$/, '')) {
    problems.push('FRONTEND_ORIGIN debe ser un origen (esquema, host y puerto, sin ruta)');
  } else if (production && origin.protocol !== 'https:') {
    problems.push('FRONTEND_ORIGIN debe usar https en producción');
  }

  let issuer = null;
  let callbackUrl = null;
  if (read('AUTH0_ISSUER')) {
    issuer = parseUrl(read('AUTH0_ISSUER'));
    if (!issuer || issuer.protocol !== 'https:' || issuer.search || issuer.hash) {
      problems.push('AUTH0_ISSUER debe ser una URL https sin parámetros');
      issuer = null;
    }
  }
  if (read('AUTH0_CALLBACK_URL')) {
    callbackUrl = parseUrl(read('AUTH0_CALLBACK_URL'));
    if (!callbackUrl || callbackUrl.search || callbackUrl.hash || callbackUrl.pathname !== '/auth/callback') {
      problems.push('AUTH0_CALLBACK_URL debe ser <FRONTEND_ORIGIN>/auth/callback');
      callbackUrl = null;
    } else if (origin && callbackUrl.origin !== origin.origin) {
      problems.push('AUTH0_CALLBACK_URL debe estar en el mismo origen que FRONTEND_ORIGIN');
      callbackUrl = null;
    }
  }

  if (missing.length > 0 || problems.length > 0) {
    if (production) {
      const parts = [];
      if (missing.length > 0) parts.push(`faltan ${missing.join(', ')}`);
      parts.push(...problems);
      throw new Error(`Configuración de autenticación incompleta o inválida en producción: ${parts.join('; ')}.`);
    }
    return Object.freeze({ configured: false, missing, problems });
  }

  return Object.freeze({
    configured: true,
    issuer,
    clientId: read('AUTH0_CLIENT_ID'),
    clientSecret: read('AUTH0_CLIENT_SECRET'),
    callbackUrl,
    postLogoutRedirectUrl: `${origin.origin}${POST_LOGOUT_PATH}`,
    secureCookies: production,
  });
}
