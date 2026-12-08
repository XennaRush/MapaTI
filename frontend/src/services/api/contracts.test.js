import { describe, expect, it } from 'vitest';

// Fuente de verdad: las constantes de validación del backend (solo se leen en esta prueba).
import * as backend from '../../../../backend/src/validation/element.validation.js';
import * as contracts from './contracts.js';

describe('contratos de Element frente al backend', () => {
  it('catálogos, orden, predeterminados y límites coinciden con backend/src/validation/element.validation.js', () => {
    expect(contracts.ELEMENT_KINDS).toEqual(backend.ELEMENT_KINDS);
    expect(contracts.ELEMENT_STATUSES).toEqual(backend.ELEMENT_STATUSES);
    expect(contracts.ELEMENT_EDITABLE_FIELDS).toEqual(backend.ELEMENT_EDITABLE_FIELDS);
    expect(contracts.ELEMENT_SORT_DEFAULT_ORDER).toEqual(backend.ELEMENT_SORT_DEFAULT_ORDER);
    expect(contracts.ELEMENT_SORT_FIELDS).toEqual(backend.ELEMENT_SORT_FIELDS);
    expect(contracts.SORT_ORDERS).toEqual(backend.SORT_ORDERS);
    expect(contracts.ELEMENT_LIST_DEFAULTS).toEqual(backend.LIST_DEFAULTS);
    expect(contracts.LIST_MAX_LIMIT).toBe(backend.LIST_MAX_LIMIT);
    expect(contracts.SEARCH_MAX_LENGTH).toBe(backend.SEARCH_MAX_LENGTH);
  });

  it('todo estado del explorador que el frontend puede producir es aceptado por la validación del backend', async () => {
    const { readListState } = await import('../../features/elements/listParams.js');
    const samples = ['', 'page=3&limit=50', 'kind=database&status=inactive&sortBy=name&sortOrder=desc', `search=${'x'.repeat(150)}`,
      'page=0&limit=500&kind=SERVER&sortBy=id&sortOrder=up', 'page=9007199254740991&limit=100'];
    for (const s of samples) {
      const state = readListState(new URLSearchParams(s));
      const query = Object.fromEntries(Object.entries(state).filter(([, v]) => v !== null).map(([k, v]) => [k, String(v)]));
      expect(() => backend.validateListElementsQuery(query), s).not.toThrow();
    }
  });
});

describe('RBAC y auditoría frente al backend', () => {
  it('ids de permiso y permisos por rol de las pruebas = backend/src/security/policy.js', async () => {
    const policy = await import('../../../../backend/src/security/policy.js');
    const { KNOWN_PERMISSIONS } = await import('../../features/auth/permissions.js');
    const { ROLE_PERMISSIONS } = await import('../../test/utils.jsx');
    expect([...KNOWN_PERMISSIONS].sort()).toEqual(Object.keys(policy.PERMISSIONS).sort());
    for (const role of ['admin', 'operator', 'viewer']) {
      expect([...ROLE_PERMISSIONS[role]].sort()).toEqual([...policy.permissionsFor(role)].sort());
    }
  });

  it('catálogos, predeterminados y límites de auditoría = backend/src/validation/audit.validation.js', async () => {
    const backendAudit = await import('../../../../backend/src/validation/audit.validation.js');
    const audit = await import('./audit.js');
    expect(audit.AUDIT_ACTIONS).toEqual(backendAudit.AUDIT_ACTIONS);
    expect(audit.AUDIT_RESOURCE_TYPES).toEqual(backendAudit.AUDIT_RESOURCE_TYPES);
    expect(audit.AUDIT_OUTCOMES).toEqual(backendAudit.AUDIT_OUTCOMES);
    expect(audit.AUDIT_LIST_DEFAULTS).toEqual(backendAudit.AUDIT_LIST_DEFAULTS);
    expect(audit.AUDIT_LIST_MAX_LIMIT).toBe(backendAudit.AUDIT_LIST_MAX_LIMIT);
  });

  it('todo estado de /audit que el frontend puede producir es aceptado por la validación del backend', async () => {
    const backendAudit = await import('../../../../backend/src/validation/audit.validation.js');
    const { readAuditListState } = await import('../../features/audit/auditModel.js');
    const samples = ['', 'page=2&limit=100', 'actorId=system&outcome=denied&resourceType=Incident',
      'from=2026-12-01T00:00:00.000Z&to=2026-12-08T00:00:00.000Z&action=authz.denied',
      'limit=500&page=0&actorId=x@y.z&resourceId=libre'];
    for (const s of samples) {
      const state = readAuditListState(new URLSearchParams(s));
      const query = Object.fromEntries(Object.entries(state).filter(([, v]) => v !== null).map(([k, v]) => [k, String(v)]));
      expect(() => backendAudit.validateListAuditEventsQuery(query), s).not.toThrow();
    }
  });
});
