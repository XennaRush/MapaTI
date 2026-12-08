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
 * GET /api/me. Devuelve { id, displayName, role }, o null si no hay sesión
 * (401). Cualquier otro fallo se propaga como ApiError.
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
  if (body?.status !== 'ok' || typeof user?.id !== 'string' || typeof user.displayName !== 'string' || !ROLES.has(user.role)) {
    throw unexpectedResponse();
  }
  return { id: user.id, displayName: user.displayName, role: user.role };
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
