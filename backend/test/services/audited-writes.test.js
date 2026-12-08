import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { WriteQueue } from '../../src/infrastructure/write-queue.js';
import { createElementService } from '../../src/services/element.service.js';
import { createIncidentService } from '../../src/services/incident.service.js';
import { createRelationshipService } from '../../src/services/relationship.service.js';
import { createTechnicianService } from '../../src/services/technician.service.js';
import { createUserAccountService } from '../../src/services/user-account.service.js';
import { createElementStore, createFakeDb } from '../helpers/fake-neo4j.js';
import { clockAt, createIncidentGraph } from '../helpers/fake-incident-graph.js';
import { createRelationshipGraph } from '../helpers/fake-relationship-graph.js';
import { createTechnicianStore } from '../helpers/fake-technician-store.js';
import { TEST_ACTOR } from '../helpers/test-actor.js';
import { createUserAccountStore } from '../helpers/fake-user-account-store.js';

/**
 * Audit Trail V1: cada escritura con éxito crea exactamente un AuditEvent con
 * la acción correcta, el actor explícito y el id del recurso, en la misma
 * transacción; un rechazo no deja evento. Dobles en memoria (sin Neo4j).
 */

const EL = '11111111-1111-4111-8111-111111111111';
const EL2 = '22222222-2222-4222-8222-222222222222';
const TEC_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TEC_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const I_OPEN = '10000000-0000-4000-8000-000000000001';
const I_ASSIGNED = '10000000-0000-4000-8000-000000000002';
const I_PROGRESS = '10000000-0000-4000-8000-000000000003';
const I_RESOLVED = '10000000-0000-4000-8000-000000000004';

/** Eventos confirmados como [acción, tipo, id]; comprueba actor, requestId y outcome. */
function events(db) {
  return db.calls.committedAuditEvents.map((e) => {
    assert.equal(e.actorId, TEST_ACTOR.actorId);
    assert.equal(e.requestId, TEST_ACTOR.requestId);
    assert.equal(e.outcome, 'success');
    return [e.action, e.resourceType, e.resourceId];
  });
}

describe('escrituras sin actor: fallo cerrado', () => {
  it('los servicios no permiten escribir sin forActor (lecturas sí)', async () => {
    const db = createFakeDb();
    const deps = { openSession: db.openSession, writeQueue: new WriteQueue() };
    const services = {
      createElement: createElementService(deps),
      createIncident: createIncidentService(deps),
      createDependency: createRelationshipService(deps),
      createTechnician: createTechnicianService(deps),
    };
    for (const [method, service] of Object.entries(services)) {
      await assert.rejects(service[method]({}), /sin actor/, method);
    }
    assert.equal(db.calls.sessionsOpened, 0);
    assert.throws(() => createElementService(deps).forActor({}), /sin actor/);
    assert.equal(typeof createElementService(deps).listElements, 'function');
  });
});

describe('Element', () => {
  // updated, deactivated y reactivated se comprueban en element.service.test.js.
  it('created: id del elemento, sin nombre ni descripción', async () => {
    const store = createElementStore();
    const db = createFakeDb({ onRun: store.onRun });
    const service = createElementService({ openSession: db.openSession, writeQueue: new WriteQueue() }).forActor(TEST_ACTOR);
    const element = await service.createElement({ name: 'SRV-01', kind: 'server', description: 'texto privado' });
    assert.deepEqual(events(db), [['element.created', 'Element', element.id]]);
    assert.doesNotMatch(JSON.stringify(db.calls.auditEvents), /SRV-01|texto privado/);
  });
});

describe('Incident', () => {
  function setup() {
    const graph = createIncidentGraph({
      elements: [{ id: EL, name: 'NAS-01', kind: 'storage', status: 'active' }],
      technicians: [{ id: TEC_A, name: 'Ana', active: true }, { id: TEC_B, name: 'Beto', active: true }],
      incidents: [
        { id: I_OPEN, title: 'Uno', severity: 'low', status: 'open', elementId: EL },
        { id: I_ASSIGNED, title: 'Dos', severity: 'low', status: 'open', elementId: EL, technicianId: TEC_A },
        { id: I_PROGRESS, title: 'Tres', severity: 'low', status: 'in_progress', elementId: EL },
        { id: I_RESOLVED, title: 'Cuatro', severity: 'low', status: 'resolved', elementId: EL, resolvedAt: clockAt(0) },
      ],
    });
    const db = createFakeDb({ onRun: graph.onRun });
    const service = createIncidentService({ openSession: db.openSession, writeQueue: new WriteQueue() }).forActor(TEST_ACTOR);
    return { db, service };
  }

  it('asignar sin técnico previo: assigned; con técnico previo: reassigned; quitar: unassigned', async () => {
    const { db, service } = setup();
    await service.assignTechnician(I_OPEN, { technicianId: TEC_A });
    await service.assignTechnician(I_ASSIGNED, { technicianId: TEC_B });
    await service.unassignTechnician(I_ASSIGNED, {});
    assert.deepEqual(events(db), [
      ['incident.assigned', 'Incident', I_OPEN],
      ['incident.reassigned', 'Incident', I_ASSIGNED],
      ['incident.unassigned', 'Incident', I_ASSIGNED],
    ]);
  });

  it('transiciones: started, resolved, closed', async () => {
    const { db, service } = setup();
    await service.startIncident(I_OPEN, {});
    await service.resolveIncident(I_PROGRESS, {});
    await service.closeIncident(I_RESOLVED, {});
    assert.deepEqual(events(db).map((e) => e[0]), ['incident.started', 'incident.resolved', 'incident.closed']);
  });

  it('created, updated y deleted; el evento no copia título ni descripción', async () => {
    const { db, service } = setup();
    const created = await service.createIncident({ title: 'Caída secreta', severity: 'high', elementId: EL, description: 'detalle privado' });
    await service.updateIncident(created.id, { title: 'Nuevo título privado' });
    await service.deleteIncident(I_OPEN, {});
    assert.deepEqual(events(db), [
      ['incident.created', 'Incident', created.id],
      ['incident.updated', 'Incident', created.id],
      ['incident.deleted', 'Incident', I_OPEN],
    ]);
    assert.doesNotMatch(JSON.stringify(db.calls.auditEvents), /secreta|privado/);
  });

  it('un rechazo (409) no deja evento', async () => {
    const { db, service } = setup();
    await assert.rejects(service.closeIncident(I_OPEN, {}), (e) => e.status === 409);
    await assert.rejects(service.unassignTechnician(I_OPEN, {}), (e) => e.status === 404);
    assert.deepEqual(db.calls.committedAuditEvents, []);
  });
});

describe('Technician', () => {
  it('created, updated, deactivated, reactivated; nunca el email', async () => {
    const store = createTechnicianStore(new Map([[TEC_A, { id: TEC_A, name: 'Ana', active: true, email: 'ana@example.com' }]]));
    const db = createFakeDb({ onRun: store.onRun });
    const service = createTechnicianService({ openSession: db.openSession, writeQueue: new WriteQueue() }).forActor(TEST_ACTOR);
    const t = await service.createTechnician({ name: 'Bea', email: 'bea@example.com' });
    await service.updateTechnician(TEC_A, { email: 'ana.nueva@example.com' });
    await service.deactivateTechnician(TEC_A, {});
    await service.reactivateTechnician(TEC_A, {});
    assert.deepEqual(events(db), [
      ['technician.created', 'Technician', t.id],
      ['technician.updated', 'Technician', TEC_A],
      ['technician.deactivated', 'Technician', TEC_A],
      ['technician.reactivated', 'Technician', TEC_A],
    ]);
    assert.doesNotMatch(JSON.stringify(db.calls.auditEvents), /@|Bea|Ana/);
  });
});

describe('Relaciones', () => {
  it('dependency y connection: created y deleted con ids compuestos', async () => {
    const graph = createRelationshipGraph({
      elements: [
        { id: EL, name: 'A', kind: 'application', status: 'active' },
        { id: EL2, name: 'B', kind: 'database', status: 'active' },
      ],
    });
    const db = createFakeDb({ onRun: graph.onRun });
    const service = createRelationshipService({ openSession: db.openSession, writeQueue: new WriteQueue() }).forActor(TEST_ACTOR);
    await service.createDependency(EL2, { requiredId: EL });
    await service.deleteDependency(EL2, EL, {});
    await service.createConnection(EL2, { elementId: EL });
    await service.deleteConnection(EL, EL2, {});
    assert.deepEqual(events(db), [
      ['dependency.created', 'Dependency', `${EL2}:${EL}`],
      ['dependency.deleted', 'Dependency', `${EL2}:${EL}`],
      ['connection.created', 'Connection', `${EL}:${EL2}`],
      ['connection.deleted', 'Connection', `${EL}:${EL2}`],
    ]);
  });
});

describe('UserAccount (script de cuentas)', () => {
  const ISS = 'https://tenant.example.test/';

  it('user.created con actor «system», sin requestId ni datos de identidad', async () => {
    const store = createUserAccountStore([]);
    const db = createFakeDb({ onRun: store.onRun });
    const service = createUserAccountService({ openSession: db.openSession, writeQueue: new WriteQueue() });
    const account = await service.createAccount({ issuer: ISS, subject: 'auth0|primero', displayName: 'Primera', role: 'admin' });
    const [event] = db.calls.committedAuditEvents;
    assert.deepEqual({ ...event, id: 'x' }, {
      id: 'x', actorId: 'system', requestId: null, action: 'user.created',
      resourceType: 'UserAccount', resourceId: account.id, outcome: 'success',
    });
    assert.doesNotMatch(JSON.stringify(event), /auth0\||tenant|Primera/);
  });

  it('el alta rechazada (regla del primer admin) no deja evento', async () => {
    const store = createUserAccountStore([]);
    const db = createFakeDb({ onRun: store.onRun });
    const service = createUserAccountService({ openSession: db.openSession, writeQueue: new WriteQueue() });
    await assert.rejects(service.createAccount({ issuer: ISS, subject: 'auth0|op', displayName: 'Op', role: 'operator' }));
    assert.deepEqual(db.calls.committedAuditEvents, []);
  });

  it('refrescar el nombre visible en el login no es una operación auditada', async () => {
    const admin = { id: 'aaaaaaaa-0000-4000-8000-000000000001', issuer: ISS, subject: 'auth0|a', displayName: 'Viejo', role: 'admin', active: true };
    const store = createUserAccountStore([admin]);
    const db = createFakeDb({ onRun: store.onRun });
    const service = createUserAccountService({ openSession: db.openSession, writeQueue: new WriteQueue() });
    await service.refreshDisplayName(admin.id, 'Nuevo');
    assert.deepEqual(db.calls.auditEvents, []);
  });
});
