import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  hasPermission, isKnownPermission, isKnownRole, PERMISSIONS, permissionsFor, ROLES,
} from '../../src/security/policy.js';

/**
 * La tabla de policy.js debe coincidir EXACTAMENTE con la matriz aprobada
 * (docs/seguridad/permissions-matrix-v1.md, §3). Se transcribe aquí a mano:
 * un cambio en la política exige cambiar también esta prueba y el documento.
 */
const VIEWER = ['elements:read', 'impact:run', 'incidents:read', 'technicians:read', 'dashboard:read'];
const OPERATOR = [...VIEWER, 'elements:write', 'elements:lifecycle', 'relationships:write', 'incidents:write',
  'incidents:transition', 'incidents:assign', 'technicians:read-contact', 'system:health'];
const ADMIN = [...OPERATOR, 'incidents:delete', 'technicians:write', 'technicians:lifecycle', 'users:admin', 'audit:read'];
const MATRIX = { viewer: VIEWER, operator: OPERATOR, admin: ADMIN };

describe('política RBAC V1 (policy.js)', () => {
  it('exactamente tres roles', () => {
    assert.deepEqual([...ROLES].sort(), ['admin', 'operator', 'viewer']);
  });

  for (const role of ['admin', 'operator', 'viewer']) {
    it(`${role}: exactamente los permisos de la matriz`, () => {
      assert.deepEqual([...permissionsFor(role)].sort(), [...MATRIX[role]].sort());
    });
  }

  it('cada permiso tiene roles conocidos, descripción y recursos (salvo users:admin, sin endpoint)', () => {
    for (const [id, p] of Object.entries(PERMISSIONS)) {
      assert.ok(p.roles.length > 0 && p.roles.every(isKnownRole), id);
      assert.equal(typeof p.description, 'string', id);
      assert.ok(Array.isArray(p.resources), id);
      if (id !== 'users:admin') assert.ok(p.resources.length > 0, id);
    }
    assert.deepEqual(PERMISSIONS['users:admin'].resources, [], 'no hay endpoints de administración de cuentas');
  });

  it('la tabla está congelada', () => {
    assert.ok(Object.isFrozen(PERMISSIONS));
    assert.throws(() => { PERMISSIONS['audit:read'] = { roles: ['viewer'] }; }, TypeError);
  });

  it('denegación por defecto: rol o permiso desconocido no conceden nada', () => {
    assert.equal(hasPermission('superadmin', 'elements:read'), false);
    assert.equal(hasPermission(undefined, 'elements:read'), false);
    assert.equal(hasPermission('ADMIN', 'elements:read'), false, 'sin normalizar mayúsculas');
    assert.equal(hasPermission('admin', 'elements:destroy'), false);
    assert.equal(hasPermission('admin', '__proto__'), false);
    assert.equal(hasPermission('admin', 'constructor'), false);
    assert.equal(isKnownPermission('toString'), false);
    assert.deepEqual(permissionsFor('root'), []);
  });

  it('casos clave de la matriz', () => {
    assert.equal(hasPermission('viewer', 'system:health'), false, 'viewer no ve la salud de Neo4j');
    assert.equal(hasPermission('viewer', 'technicians:read-contact'), false, 'viewer no ve emails');
    assert.equal(hasPermission('operator', 'incidents:delete'), false);
    assert.equal(hasPermission('operator', 'technicians:write'), false);
    assert.equal(hasPermission('operator', 'audit:read'), false);
    assert.equal(hasPermission('admin', 'audit:read'), true);
  });
});
