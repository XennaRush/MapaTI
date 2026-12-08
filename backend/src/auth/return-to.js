/**
 * Ruta interna de regreso tras iniciar sesión (evita redirecciones abiertas).
 *
 * Solo se admite una ruta relativa de la propia aplicación: empieza por una
 * única «/», sin «//» ni «\» (que los navegadores tratan como otro host), sin
 * caracteres de control, sin esquema, de longitud acotada y que no apunte a
 * /login, /auth ni /api. Cualquier otro valor se sustituye por «/».
 * La misma regla está en frontend/src/features/auth/returnTo.js.
 */
export const RETURN_TO_MAX_LENGTH = 512;
const FORBIDDEN_PREFIXES = ['/login', '/auth', '/api'];

export function safeReturnTo(value) {
  if (typeof value !== 'string') return '/';
  if (value.length === 0 || value.length > RETURN_TO_MAX_LENGTH) return '/';
  if (!value.startsWith('/') || value.startsWith('//')) return '/';
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return '/';
  const path = value.split(/[?#]/, 1)[0].toLowerCase();
  if (FORBIDDEN_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return '/';
  return value;
}
