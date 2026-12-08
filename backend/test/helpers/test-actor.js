/**
 * Identidades de prueba para RBAC y auditoría. Datos ficticios: ni cuentas
 * reales ni emails.
 */
export const TEST_USERS = Object.freeze({
  admin: Object.freeze({ id: 'aaaaaaaa-0000-4000-8000-000000000001', displayName: 'Admin de prueba', role: 'admin' }),
  operator: Object.freeze({ id: 'aaaaaaaa-0000-4000-8000-000000000002', displayName: 'Operador de prueba', role: 'operator' }),
  viewer: Object.freeze({ id: 'aaaaaaaa-0000-4000-8000-000000000003', displayName: 'Consulta de prueba', role: 'viewer' }),
});

export const TEST_REQUEST_ID = 'bbbbbbbb-0000-4000-8000-000000000001';

/** Contexto de auditoría de los servicios en las pruebas (service.forActor). */
export const TEST_ACTOR = Object.freeze({ actorId: TEST_USERS.admin.id, requestId: TEST_REQUEST_ID });

/**
 * Sustituye a requireAuthenticated en las apps mínimas de las pruebas de rutas:
 * fija req.user (como si viniera de la UserAccount) y req.requestId.
 * @param {object|(() => object)} user Usuario fijo o función que lo devuelve en cada petición.
 */
export function asUser(user = TEST_USERS.admin) {
  return (req, res, next) => {
    req.user = typeof user === 'function' ? user() : user;
    req.requestId = TEST_REQUEST_ID;
    next();
  };
}
