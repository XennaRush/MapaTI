/**
 * Política de autorización de MapaTI (RBAC V1): ÚNICA fuente de verdad de los
 * permisos. Transcribe docs/seguridad/permissions-matrix-v1.md, §3 y §4.
 *
 * - Tres roles: admin, operator, viewer. No hay otros.
 * - Cada permiso declara sus roles autorizados, su descripción y los recursos
 *   que protege. Nada fuera de este módulo decide qué puede hacer un rol: los
 *   controladores y servicios no comparan roles.
 * - Denegación por defecto: un rol desconocido o un permiso que no existe no
 *   conceden nada.
 *
 * El rol de cada petición procede SIEMPRE de la UserAccount almacenada en
 * Neo4j (requireAuthenticated); nunca de datos enviados por el cliente.
 */

export const ROLES = Object.freeze(['admin', 'operator', 'viewer']);

const ALL = ROLES;
const OPERATORS = Object.freeze(['admin', 'operator']);
const ADMINS = Object.freeze(['admin']);

/** id -> { roles, description, resources } */
export const PERMISSIONS = Object.freeze({
  'system:health': {
    roles: OPERATORS,
    description: 'Comprobar la conexión con Neo4j (versión del servidor).',
    resources: ['GET /api/health/neo4j'],
  },
  'elements:read': {
    roles: ALL,
    description: 'Consultar elementos, sus dependencias y sus conexiones.',
    resources: ['GET /api/elements', 'GET /api/elements/:id', 'GET /api/elements/:id/dependencies', 'GET /api/elements/:id/connections'],
  },
  'elements:write': {
    roles: OPERATORS,
    description: 'Registrar y editar elementos.',
    resources: ['POST /api/elements', 'PATCH /api/elements/:id'],
  },
  'elements:lifecycle': {
    roles: OPERATORS,
    description: 'Desactivar y reactivar elementos.',
    resources: ['POST /api/elements/:id/deactivate', 'POST /api/elements/:id/reactivate'],
  },
  'relationships:write': {
    roles: OPERATORS,
    description: 'Crear y eliminar dependencias (DEPENDS_ON) y conexiones (CONNECTED_TO).',
    resources: [
      'POST /api/elements/:id/dependencies', 'DELETE /api/elements/:id/dependencies/:requiredId',
      'POST /api/elements/:id/connections', 'DELETE /api/elements/:id/connections/:otherId',
    ],
  },
  'impact:run': {
    roles: ALL,
    description: 'Ejecutar el análisis de impacto.',
    resources: ['GET /api/elements/:id/impact'],
  },
  'incidents:read': {
    roles: ALL,
    description: 'Consultar incidentes.',
    resources: ['GET /api/incidents', 'GET /api/incidents/:id', 'GET /api/elements/:id/incidents'],
  },
  'incidents:write': {
    roles: OPERATORS,
    description: 'Registrar y editar incidentes.',
    resources: ['POST /api/incidents', 'PATCH /api/incidents/:id'],
  },
  'incidents:delete': {
    roles: ADMINS,
    description: 'Eliminar incidentes abiertos (D-7).',
    resources: ['DELETE /api/incidents/:id'],
  },
  'incidents:transition': {
    roles: OPERATORS,
    description: 'Iniciar, resolver y cerrar incidentes.',
    resources: ['POST /api/incidents/:id/start', 'POST /api/incidents/:id/resolve', 'POST /api/incidents/:id/close'],
  },
  'incidents:assign': {
    roles: OPERATORS,
    description: 'Asignar, reasignar y desasignar técnicos a incidentes.',
    resources: ['PUT /api/incidents/:id/technician', 'DELETE /api/incidents/:id/technician'],
  },
  'technicians:read': {
    roles: ALL,
    description: 'Consultar técnicos (sin email salvo technicians:read-contact).',
    resources: ['GET /api/technicians', 'GET /api/technicians/:id'],
  },
  'technicians:read-contact': {
    roles: OPERATORS,
    description: 'Ver el email de los técnicos (D-6).',
    resources: ['campo email de las respuestas de técnicos'],
  },
  'technicians:write': {
    roles: ADMINS,
    description: 'Registrar y editar técnicos (datos personales).',
    resources: ['POST /api/technicians', 'PATCH /api/technicians/:id'],
  },
  'technicians:lifecycle': {
    roles: ADMINS,
    description: 'Desactivar y reactivar técnicos.',
    resources: ['POST /api/technicians/:id/deactivate', 'POST /api/technicians/:id/reactivate'],
  },
  'dashboard:read': {
    roles: ALL,
    description: 'Consultar el panel operativo.',
    resources: ['GET /api/dashboard/summary'],
  },
  'audit:read': {
    roles: ADMINS,
    description: 'Consultar el registro de auditoría.',
    resources: ['GET /api/audit-events'],
  },
  'users:admin': {
    roles: ADMINS,
    description: 'Administrar cuentas. Sin endpoints en el alcance académico: las cuentas se gestionan con el script users:create.',
    resources: [],
  },
});

for (const permission of Object.values(PERMISSIONS)) {
  Object.freeze(permission);
  Object.freeze(permission.resources);
}

export function isKnownRole(role) {
  return typeof role === 'string' && ROLES.includes(role);
}

export function isKnownPermission(permission) {
  return typeof permission === 'string' && Object.hasOwn(PERMISSIONS, permission);
}

/** ¿Concede el rol este permiso? Rol o permiso desconocidos: false. */
export function hasPermission(role, permission) {
  if (!isKnownRole(role) || !isKnownPermission(permission)) return false;
  return PERMISSIONS[permission].roles.includes(role);
}

/** Permisos efectivos de un rol, en el orden de la tabla (vacío si el rol es desconocido). */
export function permissionsFor(role) {
  return Object.keys(PERMISSIONS).filter((permission) => hasPermission(role, permission));
}
