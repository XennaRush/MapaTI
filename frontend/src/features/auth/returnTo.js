/**
 * Ruta interna de regreso tras iniciar sesión. Misma regla que el backend
 * (backend/src/auth/return-to.js): solo rutas relativas de la aplicación, sin
 * «//», «\», caracteres de control ni destinos de autenticación (/login,
 * /auth, /api). Cualquier otro valor se sustituye por «/». Evita redirecciones
 * abiertas y bucles con la propia pantalla de acceso.
 */
export const RETURN_TO_MAX_LENGTH = 512;
const FORBIDDEN_PREFIXES = ['/login', '/auth', '/api'];

export function safeReturnTo(value) {
  if (typeof value !== 'string') return '/';
  if (value.length === 0 || value.length > RETURN_TO_MAX_LENGTH) return '/';
  if (!value.startsWith('/') || value.startsWith('//')) return '/';
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return '/';
  const path = value.split(/[?#]/, 1)[0].toLowerCase();
  if (FORBIDDEN_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return '/';
  return value;
}

/** URL de /auth/login con la ruta de regreso (navegación completa del navegador). */
export function loginUrl(returnTo) {
  const target = safeReturnTo(returnTo);
  return target === '/' ? '/auth/login' : `/auth/login?returnTo=${encodeURIComponent(target)}`;
}
