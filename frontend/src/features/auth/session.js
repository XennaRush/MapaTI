import { ApiError, unexpectedResponse } from '../../services/api/client.js';

/**
 * Sesión del usuario (docs/arquitectura/api-autenticacion.md).
 *
 * La sesión vive en el backend (cookie HttpOnly mapati_session): el frontend
 * NUNCA ve tokens ni el identificador de sesión, y no guarda nada en
 * localStorage ni sessionStorage. El estado se obtiene de GET /api/me y se
 * comparte por TanStack Query con la clave SESSION_QUERY_KEY.
 */
export const SESSION_QUERY_KEY = Object.freeze(['auth', 'me']);

const ROLES = new Set(['admin', 'operator', 'viewer']);

/**
 * GET /api/me. Devuelve { id, displayName, role, permissions }, o null si no
 * hay sesión (401). Cualquier otro fallo se propaga como ApiError.
 *
 * `permissions` es la lista que el backend deriva del rol (RBAC V1); se
 * conservan solo cadenas. El frontend no la calcula ni la amplía.
 */
export async function getCurrentUser(client, { signal } = {}) {
  let body;
  try {
    body = await client.request('/api/me', { signal });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
  const user = body?.data;
  if (body?.status !== 'ok' || typeof user?.id !== 'string' || typeof user.displayName !== 'string' || !ROLES.has(user.role)
    || !Array.isArray(user.permissions) || !user.permissions.every((p) => typeof p === 'string')) {
    throw unexpectedResponse();
  }
  return { id: user.id, displayName: user.displayName, role: user.role, permissions: Object.freeze([...user.permissions]) };
}

/**
 * POST /auth/logout. El backend destruye la sesión y devuelve la URL de cierre
 * del proveedor (o null).
 * @returns {Promise<string|null>}
 */
export async function requestLogout(client) {
  const body = await client.request('/auth/logout', { method: 'POST' });
  const url = body?.data?.logoutUrl;
  return typeof url === 'string' && /^https:\/\//.test(url) ? url : null;
}

/** Marca la sesión como cerrada en la caché (tras un 401 o al salir). */
export function markSignedOut(queryClient) {
  queryClient.setQueryData(SESSION_QUERY_KEY, null);
}

/** Elimina de la caché todos los datos que no son de sesión (no quedan visibles datos anteriores). */
export function removeProtectedData(queryClient) {
  queryClient.cancelQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
}

/**
 * Datos protegidos por usuario: si la sesión pasa a ser de OTRO usuario (otra
 * cuenta en la misma pestaña, sin recargar), se eliminan de la caché todos los
 * datos del anterior antes de mostrar nada. Devuelve la función para dejar de
 * observar.
 */
export function watchSessionUser(queryClient) {
  let lastUserId = queryClient.getQueryData(SESSION_QUERY_KEY)?.id ?? null;
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.query.queryKey[0] !== SESSION_QUERY_KEY[0] || event.query.queryKey[1] !== SESSION_QUERY_KEY[1]) return;
    const userId = event.query.state.data?.id ?? null;
    if (userId === lastUserId) return;
    if (lastUserId !== null || userId === null) removeProtectedData(queryClient);
    lastUserId = userId;
  });
}

/**
 * Reacción del cliente HTTP a un 403: el rol de la cuenta pudo cambiar desde
 * que se cargó la sesión. Se vuelve a pedir GET /api/me para que la interfaz
 * muestre los permisos actuales. Un 403 de la propia /api/me no se reintenta
 * (evita un bucle).
 */
export function createForbiddenHandler(getQueryClient) {
  return (path) => {
    if (path === '/api/me') return;
    getQueryClient()?.invalidateQueries({ queryKey: SESSION_QUERY_KEY, exact: true });
  };
}

/**
 * Reacción del cliente HTTP a un 401 de cualquier petición: la sesión caducó o
 * la cuenta fue desactivada. Solo marca la sesión como cerrada; la protección
 * de rutas lleva a /login (una sola vez: /login no hace peticiones protegidas
 * y no vuelve a consultar /api/me mientras la sesión conste como cerrada).
 */
export function createUnauthorizedHandler(getQueryClient) {
  return () => {
    const queryClient = getQueryClient();
    if (queryClient && queryClient.getQueryData(SESSION_QUERY_KEY) !== null) markSignedOut(queryClient);
  };
}
