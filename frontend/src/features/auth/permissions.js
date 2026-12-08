import { useSession } from './useSession.js';

/**
 * Permisos en el frontend (RBAC V1, docs/seguridad/permissions-matrix-v1.md).
 *
 * El frontend NO decide qué puede hacer cada rol: GET /api/me devuelve la lista
 * `permissions` que el backend deriva del rol de la UserAccount
 * (backend/src/security/policy.js), y `can(user, permiso)` solo consulta esa
 * lista. Ocultar una acción es comodidad de interfaz; la autoridad es
 * authorize() en cada endpoint del backend, que responde 403 a todo lo demás.
 *
 * Denegación por defecto: sin usuario, sin lista o con un permiso que no está
 * en la lista, `can` devuelve false.
 */

/** Identificadores reales de permiso (los mismos que el backend). */
export const PERMISSIONS = Object.freeze({
  SYSTEM_HEALTH: 'system:health',
  ELEMENTS_READ: 'elements:read',
  ELEMENTS_WRITE: 'elements:write',
  ELEMENTS_LIFECYCLE: 'elements:lifecycle',
  RELATIONSHIPS_WRITE: 'relationships:write',
  IMPACT_RUN: 'impact:run',
  INCIDENTS_READ: 'incidents:read',
  INCIDENTS_WRITE: 'incidents:write',
  INCIDENTS_DELETE: 'incidents:delete',
  INCIDENTS_TRANSITION: 'incidents:transition',
  INCIDENTS_ASSIGN: 'incidents:assign',
  TECHNICIANS_READ: 'technicians:read',
  TECHNICIANS_READ_CONTACT: 'technicians:read-contact',
  TECHNICIANS_WRITE: 'technicians:write',
  TECHNICIANS_LIFECYCLE: 'technicians:lifecycle',
  DASHBOARD_READ: 'dashboard:read',
  AUDIT_READ: 'audit:read',
  USERS_ADMIN: 'users:admin',
});

export const KNOWN_PERMISSIONS = Object.freeze(Object.values(PERMISSIONS));

/** ¿Tiene el usuario de la sesión este permiso? */
export function can(user, permission) {
  return Array.isArray(user?.permissions) && user.permissions.includes(permission);
}

/**
 * Función `can` ligada al usuario de la sesión actual. Mientras la sesión no
 * se conoce, todo se deniega.
 */
export function useCan() {
  const { data: user } = useSession();
  return (permission) => can(user, permission);
}
