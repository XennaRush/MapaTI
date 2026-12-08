/**
 * Cookies de autenticación. No contienen datos personales ni roles: solo
 * identificadores aleatorios opacos.
 *
 * - mapati_session: sesión del backend. HttpOnly, SameSite=Lax, Path=/, sin
 *   Domain, Secure en producción. Cookie de sesión del navegador (sin Max-Age):
 *   la caducidad real la decide el servidor.
 * - mapati_login: transacción OIDC pendiente. Mismos atributos y Max-Age de
 *   10 minutos.
 *
 * En producción (cookies Secure) los nombres llevan el prefijo «__Host-»
 * (auth-architecture-v1.md, §6): el navegador solo acepta la cookie si es
 * Secure, Path=/ y sin Domain, así que un subdominio no puede fijarla ni
 * sobrescribirla. En desarrollo (http://localhost) el prefijo no es posible.
 */
import { LOGIN_TRANSACTION_TTL_MS } from './login-transactions.js';

export const SESSION_COOKIE = 'mapati_session';
export const LOGIN_COOKIE = 'mapati_login';
const HOST_PREFIX = '__Host-';

/** Nombres efectivos de las cookies según el entorno. */
export function cookieNames(secure) {
  const prefix = secure ? HOST_PREFIX : '';
  return Object.freeze({ session: `${prefix}${SESSION_COOKIE}`, login: `${prefix}${LOGIN_COOKIE}` });
}

function baseOptions(secure) {
  return { httpOnly: true, sameSite: 'lax', path: '/', secure: Boolean(secure) };
}

export function sessionCookieOptions(secure) {
  return baseOptions(secure);
}

export function loginCookieOptions(secure) {
  return { ...baseOptions(secure), maxAge: LOGIN_TRANSACTION_TTL_MS };
}

/** Opciones para borrar la cookie (deben coincidir en path, sameSite y secure). */
export function clearCookieOptions(secure) {
  return baseOptions(secure);
}

/**
 * Lee una cookie de la cabecera Cookie sin dependencias. Devuelve el valor de
 * la primera aparición, o undefined. Los valores de MapaTI son base64url: no
 * necesitan decodificación, y cualquier otro valor se trata como ausente.
 */
export function readCookie(req, name) {
  const header = req.headers.cookie;
  if (typeof header !== 'string' || header === '') return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    return /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : undefined;
  }
  return undefined;
}
