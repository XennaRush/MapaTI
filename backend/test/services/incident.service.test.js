import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { AUDIT_QUERIES } from '../../src/repositories/audit.repository.js';
import { ConflictError, NotFoundError, ValidationError } from '../../src/errors/http-errors.js';
import { NEO4J_WRITE_TRANSACTION_TIMEOUT_MS, WriteQueue } from '../../src/infrastructure/write-queue.js';
import { INCIDENT_QUERIES as Q } from '../../src/repositories/incident.repository.js';
import {
  createIncidentService,
  INCIDENT_MESSAGES as M,
  transitionConflictMessage,
} from '../../src/services/incident.service.js';
import { TEST_ACTOR } from '../helpers/test-actor.js';
import { createFakeDb, scriptedQueries } from '../helpers/fake-neo4j.js';
import { clockAt, createIncidentGraph } from '../helpers/fake-incident-graph.js';

/**
 * Pruebas del servicio con Neo4j simulado. El grafo en memoria responde con la
 * semántica ESPERADA de cada consulta: verifican las decisiones del servicio,
 * el uso de la cola y de las transacciones, no lo que Neo4j haría realmente.
 */

const EL_ACTIVE = '11111111-1111-4111-8111-111111111111';
const EL_INACTIVE = '22222222-2222-4222-8222-222222222222';
const EL_MISSING = '99999999-9999-4999-8999-999999999999';
const TEC_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TEC_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TEC_OFF = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const TEC_MISSING = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const I_OPEN = '10000000-0000-4000-8000-000000000001';
const I_PROGRESS = '10000000-0000-4000-8000-000000000002';
const I_RESOLVED = '10000000-0000-4000-8000-000000000003';
const I_CLOSED = '10000000-0000-4000-8000-000000000004';
const I_WEIRD = '10000000-0000-4000-8000-000000000005';
const I_EXTRA = '10000000-0000-4000-8000-000000000006';
const I_MISSING = '10000000-0000-4000-8000-000000000099';

const base = (id, status, extra = {}) => ({
  id, title: `Incidente ${status}`, severity: 'medium', status, elementId: EL_ACTIVE, ...extra,
});

function initialGraph() {
  return {
    elements: [
      { id: EL_ACTIVE, name: 'NAS-01', kind: 'storage', status: 'active' },
      { id: EL_INACTIVE, name: 'Legacy', kind: 'application', status: 'inactive' },
    ],
    technicians: [
      { id: TEC_A, name: 'Ana', active: true },
      { id: TEC_B, name: 'Beto', active: true },
      { id: TEC_OFF, name: 'Carla', active: false },
    ],
    incidents: [
      base(I_OPEN, 'open', { technicianId: TEC_OFF }),
      base(I_PROGRESS, 'in_progress', { severity: 'critical', title: 'Disco lleno' }),
      base(I_RESOLVED, 'resolved', { resolvedAt: clockAt(0), technicianId: TEC_A }),
      base(I_CLOSED, 'closed', { resolvedAt: clockAt(0), elementId: EL_INACTIVE }),
      base(I_WEIRD, 'reopened'),
      base(I_EXTRA, 'open', { extraRelationships: 1 }),
    ],
  };
}

function spyQueue() {
  const queue = new WriteQueue();
  const original = queue.enqueue.bind(queue);
  queue.enqueueCalls = 0;
  queue.enqueue = (operation) => {
    queue.enqueueCalls += 1;
    return original(operation);
  };
  return queue;
}

function setup({ onRun, dbOptions = {}, queue = spyQueue() } = {}) {
  const graph = createIncidentGraph(initialGraph());
  const db = createFakeDb({ onRun: onRun ?? graph.onRun, ...dbOptions });
  const service = createIncidentService({ openSession: db.openSession, writeQueue: queue }).forActor(TEST_ACTOR);
  return { service, db, graph, queue };
}

/** Consultas ejecutadas, por nombre; el alta del AuditEvent aparece como 'AUDIT_EVENT'. */
const queriesRun = (db) => db.calls.runs.map((r) => (r.query === AUDIT_QUERIES.CREATE_AUDIT_EVENT ? 'AUDIT_EVENT' : Object.keys(Q).find((k) => Q[k] === r.query) ?? 'LIST'));

function httpError(Type, message) {
  return (error) => {
    assert.ok(error instanceof Type, `se esperaba ${Type.name}, llegó ${error?.name}: ${error?.message}`);
    if (message !== undefined) assert.equal(error.message, message);
    return true;
  };
}

describe('createIncidentService', () => {
  it('exige openSession y writeQueue', () => {
    assert.throws(() => createIncidentService({}), TypeError);
    assert.throws(() => createIncidentService({ openSession: () => ({}) }), TypeError);
  });
});

describe('createIncident', () => {
  it('crea en open con OCCURRED_ON, fechas del servidor y una sola transacción en la cola', async () => {
    const { service, db, graph, queue } = setup();
    const incident = await service.createIncident({ title: ' Falla ', severity: 'high', elementId: EL_ACTIVE.toUpperCase() });

    assert.match(incident.id, /^[0-9a-f-]{36}$/);
    assert.equal(incident.title, 'Falla');
    assert.equal(incident.status, 'open');
    assert.equal(incident.reportedAt, incident.updatedAt);
    assert.equal(incident.resolvedAt, null);
    assert.deepEqual(incident.element, { id: EL_ACTIVE, name: 'NAS-01', kind: 'storage', status: 'active' });
    assert.equal(incident.technician, null);
    assert.equal(graph.occurredOn.get(incident.id), EL_ACTIVE);
    assert.equal(queue.enqueueCalls, 1);
    assert.equal(db.calls.executeWrite.length, 1);
    assert.equal(db.calls.executeWrite[0].config.timeout, NEO4J_WRITE_TRANSACTION_TIMEOUT_MS);
    assert.equal(db.calls.sessionsClosed, db.calls.sessionsOpened);
    assert.deepEqual(queriesRun(db), ['CREATE_INCIDENT', 'FIND_INCIDENT_BY_ID', 'AUDIT_EVENT']);
    assert.deepEqual(db.calls.committedAuditEvents.map((e) => [e.action, e.resourceType, e.resourceId]),
      [['incident.created', 'Incident', incident.id]]);
    assert.equal(graph.elements.get(EL_ACTIVE).status, 'active'); // el elemento no se modifica
  });

  it('admite elementos inactivos (registro histórico, 6.6)', async () => {
    const { service } = setup();
    const incident = await service.createIncident({ title: 'x', severity: 'low', elementId: EL_INACTIVE });
    assert.equal(incident.element.status, 'inactive');
  });

  it('elemento inexistente: 404 y sin nodos huérfanos', async () => {
    const { service, graph } = setup();
    const before = graph.incidents.size;
    await assert.rejects(service.createIncident({ title: 'x', severity: 'low', elementId: EL_MISSING }),
      httpError(NotFoundError, M.ELEMENT_NOT_FOUND));
    assert.equal(graph.incidents.size, before);
  });

  it('validación local antes de la cola: no abre sesión', async () => {
    const { service, db, queue } = setup();
    await assert.rejects(service.createIncident({ title: 'x', severity: 'low', elementId: EL_ACTIVE, status: 'closed' }),
      ValidationError);
    assert.equal(queue.enqueueCalls, 0);
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('reintento ambiguo de executeWrite: mismo id, un solo incidente y una sola OCCURRED_ON', async () => {
    const { service, graph, db } = setup({ dbOptions: { replayWrite: true } });
    // replayWrite se aplica a createFakeDb; el grafo es el mismo en ambos intentos.
    const before = graph.incidents.size;
    const incident = await service.createIncident({ title: 'x', severity: 'low', elementId: EL_ACTIVE });
    assert.equal(graph.incidents.size, before + 1);
    const creates = db.calls.runs.filter((r) => r.query === Q.CREATE_INCIDENT);
    assert.equal(creates.length, 2);
    assert.equal(creates[0].params.id, creates[1].params.id);
    assert.equal(creates[0].params.id, incident.id);
  });
});

describe('getIncidentById', () => {
  it('devuelve incidente, elemento y técnico; lectura fuera de la cola', async () => {
    const { service, db, queue } = setup();
    const incident = await service.getIncidentById(I_OPEN.toUpperCase());
    assert.equal(incident.id, I_OPEN);
    assert.deepEqual(incident.technician, { id: TEC_OFF, name: 'Carla', active: false });
    assert.equal(incident.element.id, EL_ACTIVE);
    assert.equal(queue.enqueueCalls, 0);
    assert.equal(db.calls.executeRead.length, 1);
    assert.equal(db.calls.sessionsClosed, 1);
  });

  it('404 si no existe; 400 si el id no es UUID (sin sesión)', async () => {
    const { service, db } = setup();
    await assert.rejects(service.getIncidentById(I_MISSING), httpError(NotFoundError, M.NOT_FOUND));
    await assert.rejects(service.getIncidentById('x'), ValidationError);
    assert.equal(db.calls.sessionsOpened, 1);
  });
});

describe('listIncidents', () => {
  it('conteo y página en una sola transacción de lectura', async () => {
    const { service, db, queue } = setup();
    const { items, pagination } = await service.listIncidents({ limit: '2' });
    assert.equal(items.length, 2);
    assert.deepEqual(pagination, { page: 1, limit: 2, total: 6, totalPages: 3, hasNextPage: true, hasPreviousPage: false });
    assert.equal(db.calls.executeRead.length, 1);
    assert.equal(queue.enqueueCalls, 0);
  });

  it('filtros y búsqueda en el título', async () => {
    const { service } = setup();
    const byStatus = await service.listIncidents({ status: 'open' });
    assert.deepEqual(byStatus.items.map((i) => i.id).sort(), [I_EXTRA, I_OPEN].sort());
    const bySearch = await service.listIncidents({ search: 'DISCO' });
    assert.deepEqual(bySearch.items.map((i) => i.id), [I_PROGRESS]);
    const byElement = await service.listIncidents({ elementId: EL_INACTIVE });
    assert.deepEqual(byElement.items.map((i) => i.id), [I_CLOSED]);
    const bySeverity = await service.listIncidents({ severity: 'critical' });
    assert.deepEqual(bySeverity.items.map((i) => i.id), [I_PROGRESS]);
  });

  it('página fuera de rango: no consulta la lista', async () => {
    const { service, db } = setup();
    const { items, pagination } = await service.listIncidents({ page: '9' });
    assert.deepEqual(items, []);
    assert.equal(pagination.total, 6);
    assert.deepEqual(queriesRun(db), ['COUNT_INCIDENTS']);
  });

  it('parámetros no válidos: 400 sin sesión', async () => {
    const { service, db } = setup();
    await assert.rejects(service.listIncidents({ sortBy: 'id' }), ValidationError);
    assert.equal(db.calls.sessionsOpened, 0);
  });
});

describe('listElementIncidents', () => {
  it('incidentes del elemento con filtros; 404 si el elemento no existe', async () => {
    const { service, queue } = setup();
    const all = await service.listElementIncidents(EL_ACTIVE, {});
    assert.equal(all.length, 5);
    assert.deepEqual(Object.keys(all[0]).filter((k) => !['description'].includes(k)),
      ['id', 'title', 'severity', 'status', 'reportedAt', 'updatedAt', 'resolvedAt']);
    const filtered = await service.listElementIncidents(EL_ACTIVE, { status: 'resolved' });
    assert.deepEqual(filtered.map((i) => i.id), [I_RESOLVED]);
    assert.deepEqual(await service.listElementIncidents(EL_INACTIVE, { severity: 'critical' }), []);
    await assert.rejects(service.listElementIncidents(EL_MISSING, {}), httpError(NotFoundError, M.ELEMENT_NOT_FOUND));
    await assert.rejects(service.listElementIncidents('x', {}), ValidationError);
    assert.equal(queue.enqueueCalls, 0);
  });
});

describe('updateIncident', () => {
  it('edita en open e in_progress y actualiza updatedAt', async () => {
    const { service } = setup();
    const before = await service.getIncidentById(I_PROGRESS);
    const updated = await service.updateIncident(I_PROGRESS, { title: 'Nuevo', severity: 'low', description: 'd' });
    assert.equal(updated.title, 'Nuevo');
    assert.equal(updated.severity, 'low');
    assert.equal(updated.description, 'd');
    assert.equal(updated.status, 'in_progress');
    assert.equal(updated.reportedAt, before.reportedAt);
    assert.notEqual(updated.updatedAt, before.updatedAt);

    const removed = await service.updateIncident(I_PROGRESS, { description: '' });
    assert.equal('description' in removed, false);
    assert.equal(removed.title, 'Nuevo'); // los campos omitidos no cambian
  });

  it('409 en resolved y closed, sin escribir', async () => {
    const { service, db } = setup();
    for (const id of [I_RESOLVED, I_CLOSED]) {
      await assert.rejects(service.updateIncident(id, { title: 'x' }), httpError(ConflictError, M.NOT_EDITABLE));
    }
    assert.ok(!queriesRun(db).includes('UPDATE_INCIDENT'));
  });

  it('404, estado desconocido y validación', async () => {
    const { service } = setup();
    await assert.rejects(service.updateIncident(I_MISSING, { title: 'x' }), httpError(NotFoundError, M.NOT_FOUND));
    await assert.rejects(service.updateIncident(I_WEIRD, { title: 'x' }), httpError(ConflictError, M.UNKNOWN_STATUS));
    await assert.rejects(service.updateIncident(I_OPEN, { status: 'closed' }), ValidationError);
  });

  it('la escritura protegida no devuelve filas: 409 STATE_CHANGED', async () => {
    const { service } = setup({
      onRun: scriptedQueries({
        [Q.GET_INCIDENT_STATE]: () => [{ status: 'open', technicianIds: [], occurredOn: 1, assignedTo: 0, relationships: 1 }],
        [Q.UPDATE_INCIDENT]: () => [],
      }),
    });
    await assert.rejects(service.updateIncident(I_OPEN, { title: 'x' }), httpError(ConflictError, M.STATE_CHANGED));
  });
});

describe('transiciones (6.10)', () => {
  it('open -> in_progress -> resolved -> closed con sus fechas', async () => {
    const { service } = setup();
    const created = await service.createIncident({ title: 'x', severity: 'low', elementId: EL_ACTIVE });
    const started = await service.startIncident(created.id);
    assert.equal(started.status, 'in_progress');
    assert.equal(started.resolvedAt, null);
    assert.notEqual(started.updatedAt, created.updatedAt);

    const resolved = await service.resolveIncident(created.id, {});
    assert.equal(resolved.status, 'resolved');
    assert.equal(resolved.resolvedAt, resolved.updatedAt);
    assert.equal(resolved.reportedAt, created.reportedAt);

    const closed = await service.closeIncident(created.id);
    assert.equal(closed.status, 'closed');
    assert.equal(closed.resolvedAt, resolved.resolvedAt); // se conserva
    assert.notEqual(closed.updatedAt, resolved.updatedAt);
  });

  it('saltos, retrocesos y mismo estado: 409 sin escribir', async () => {
    const { service, db } = setup();
    const cases = [
      ['resolveIncident', I_OPEN, 'resolve', 'open'],
      ['closeIncident', I_OPEN, 'close', 'open'],
      ['startIncident', I_PROGRESS, 'start', 'in_progress'],
      ['startIncident', I_RESOLVED, 'start', 'resolved'],
      ['resolveIncident', I_RESOLVED, 'resolve', 'resolved'],
      ['closeIncident', I_CLOSED, 'close', 'closed'],
      ['startIncident', I_CLOSED, 'start', 'closed'],
    ];
    for (const [method, id, transition, status] of cases) {
      await assert.rejects(service[method](id), httpError(ConflictError, transitionConflictMessage(transition, status)));
    }
    assert.ok(queriesRun(db).every((q) => q === 'GET_INCIDENT_STATE'));
  });

  it('mensajes de conflicto', () => {
    assert.equal(transitionConflictMessage('start', 'in_progress'), 'El incidente ya está en estado in_progress.');
    assert.equal(transitionConflictMessage('resolve', 'open'),
      'No se puede resolver el incidente: su estado es open y la operación requiere in_progress.');
  });

  it('no existe la reapertura', () => {
    const { service } = setup();
    assert.equal(service.reopenIncident, undefined);
  });

  it('404, estado desconocido, cuerpo no vacío', async () => {
    const { service, queue } = setup();
    await assert.rejects(service.startIncident(I_MISSING), httpError(NotFoundError, M.NOT_FOUND));
    await assert.rejects(service.startIncident(I_WEIRD), httpError(ConflictError, M.UNKNOWN_STATUS));
    const calls = queue.enqueueCalls;
    await assert.rejects(service.startIncident(I_OPEN, { status: 'in_progress' }), ValidationError);
    assert.equal(queue.enqueueCalls, calls);
  });

  it('reintento ambiguo tras una transición confirmada: 409 y el estado queda aplicado', async () => {
    const { service, graph } = setup({ dbOptions: { replayWrite: true } });
    await assert.rejects(service.startIncident(I_OPEN),
      httpError(ConflictError, transitionConflictMessage('start', 'in_progress')));
    assert.equal(graph.incidents.get(I_OPEN).status, 'in_progress');
  });

  it('escritura protegida sin filas: 409 STATE_CHANGED', async () => {
    const { service } = setup({
      onRun: scriptedQueries({
        [Q.GET_INCIDENT_STATE]: () => [{ status: 'in_progress', technicianIds: [], occurredOn: 1, assignedTo: 0, relationships: 1 }],
        [Q.RESOLVE_INCIDENT]: () => [],
      }),
    });
    await assert.rejects(service.resolveIncident(I_PROGRESS), httpError(ConflictError, M.STATE_CHANGED));
  });
});

describe('asignación de técnicos (6.11)', () => {
  it('asigna, reasigna (una sola ASSIGNED_TO) y actualiza updatedAt', async () => {
    const { service, graph } = setup();
    const before = await service.getIncidentById(I_PROGRESS);
    const assigned = await service.assignTechnician(I_PROGRESS, { technicianId: TEC_A });
    assert.deepEqual(assigned.technician, { id: TEC_A, name: 'Ana', active: true });
    assert.notEqual(assigned.updatedAt, before.updatedAt);

    const reassigned = await service.assignTechnician(I_PROGRESS, { technicianId: TEC_B.toUpperCase() });
    assert.equal(reassigned.technician.id, TEC_B);
    assert.equal(graph.assignedTo.get(I_PROGRESS), TEC_B);
    assert.notEqual(reassigned.updatedAt, assigned.updatedAt);
  });

  it('reasigna desde un técnico inactivo a uno activo (el inactivo conserva sus asignaciones hasta entonces)', async () => {
    const { service } = setup();
    const before = await service.getIncidentById(I_OPEN);
    assert.equal(before.technician.active, false);
    const after = await service.assignTechnician(I_OPEN, { technicianId: TEC_A });
    assert.equal(after.technician.id, TEC_A);
  });

  it('rechazos: estado, técnico inexistente, inactivo, ya asignado', async () => {
    const { service, db } = setup();
    await assert.rejects(service.assignTechnician(I_RESOLVED, { technicianId: TEC_B }),
      httpError(ConflictError, M.ASSIGNMENT_NOT_ALLOWED));
    await assert.rejects(service.assignTechnician(I_CLOSED, { technicianId: TEC_B }),
      httpError(ConflictError, M.ASSIGNMENT_NOT_ALLOWED));
    await assert.rejects(service.assignTechnician(I_PROGRESS, { technicianId: TEC_MISSING }),
      httpError(NotFoundError, M.TECHNICIAN_NOT_FOUND));
    await assert.rejects(service.assignTechnician(I_PROGRESS, { technicianId: TEC_OFF }),
      httpError(ConflictError, M.TECHNICIAN_INACTIVE));
    await assert.rejects(service.assignTechnician(I_OPEN, { technicianId: TEC_OFF }),
      httpError(ConflictError, M.TECHNICIAN_INACTIVE));
    await assert.rejects(service.assignTechnician(I_MISSING, { technicianId: TEC_A }),
      httpError(NotFoundError, M.NOT_FOUND));
    assert.ok(!queriesRun(db).includes('ASSIGN_TECHNICIAN'));
  });

  it('asignar el mismo técnico: 409 sin escribir (también tras un reintento ambiguo)', async () => {
    const { service, graph } = setup({ dbOptions: { replayWrite: true } });
    await assert.rejects(service.assignTechnician(I_PROGRESS, { technicianId: TEC_A }),
      httpError(ConflictError, M.ALREADY_ASSIGNED));
    assert.equal(graph.assignedTo.get(I_PROGRESS), TEC_A);
  });

  it('active no booleano se trata como no activo', async () => {
    const { service } = setup({
      onRun: scriptedQueries({
        [Q.GET_INCIDENT_STATE]: () => [{ status: 'open', technicianIds: [], occurredOn: 1, assignedTo: 0, relationships: 1 }],
        [Q.GET_TECHNICIAN_STATE]: () => [{ active: 'true' }],
      }),
    });
    await assert.rejects(service.assignTechnician(I_OPEN, { technicianId: TEC_A }),
      httpError(ConflictError, M.TECHNICIAN_INACTIVE));
  });

  it('escritura protegida sin filas: 409 STATE_CHANGED', async () => {
    const { service } = setup({
      onRun: scriptedQueries({
        [Q.GET_INCIDENT_STATE]: () => [{ status: 'open', technicianIds: [], occurredOn: 1, assignedTo: 0, relationships: 1 }],
        [Q.GET_TECHNICIAN_STATE]: () => [{ active: true }],
        [Q.ASSIGN_TECHNICIAN]: () => [],
      }),
    });
    await assert.rejects(service.assignTechnician(I_OPEN, { technicianId: TEC_A }),
      httpError(ConflictError, M.STATE_CHANGED));
  });

  it('desasigna y actualiza updatedAt; 404 si no tiene técnico; 409 si el estado no lo permite', async () => {
    const { service, graph } = setup();
    const before = await service.getIncidentById(I_OPEN);
    const after = await service.unassignTechnician(I_OPEN);
    assert.equal(after.technician, null);
    assert.equal(graph.assignedTo.has(I_OPEN), false);
    assert.equal(graph.technicians.has(TEC_OFF), true); // nunca borra el técnico
    assert.notEqual(after.updatedAt, before.updatedAt);

    await assert.rejects(service.unassignTechnician(I_OPEN), httpError(NotFoundError, M.NOT_ASSIGNED));
    await assert.rejects(service.unassignTechnician(I_RESOLVED), httpError(ConflictError, M.ASSIGNMENT_NOT_ALLOWED));
    await assert.rejects(service.unassignTechnician(I_OPEN, { technicianId: TEC_A }), ValidationError);
  });

  it('reintento ambiguo de una desasignación confirmada: 404 y el técnico queda desasignado', async () => {
    const { service, graph } = setup({ dbOptions: { replayWrite: true } });
    await assert.rejects(service.unassignTechnician(I_OPEN), httpError(NotFoundError, M.NOT_ASSIGNED));
    assert.equal(graph.assignedTo.has(I_OPEN), false);
  });
});

describe('deleteIncident (6.14)', () => {
  it('elimina un incidente open con sus relaciones, nunca el elemento ni el técnico', async () => {
    const { service, graph } = setup();
    const result = await service.deleteIncident(I_OPEN);
    assert.equal(result, undefined);
    assert.equal(graph.incidents.has(I_OPEN), false);
    assert.equal(graph.occurredOn.has(I_OPEN), false);
    assert.equal(graph.assignedTo.has(I_OPEN), false);
    assert.equal(graph.elements.has(EL_ACTIVE), true);
    assert.equal(graph.technicians.has(TEC_OFF), true);
  });

  it('409 fuera de open, 404 si no existe, 409 con relaciones no previstas', async () => {
    const { service, graph, db } = setup();
    for (const id of [I_PROGRESS, I_RESOLVED, I_CLOSED]) {
      await assert.rejects(service.deleteIncident(id), httpError(ConflictError, M.DELETE_NOT_ALLOWED));
    }
    await assert.rejects(service.deleteIncident(I_MISSING), httpError(NotFoundError, M.NOT_FOUND));
    await assert.rejects(service.deleteIncident(I_EXTRA), httpError(ConflictError, M.UNEXPECTED_RELATIONSHIPS));
    assert.equal(graph.incidents.has(I_EXTRA), true);
    assert.ok(!queriesRun(db).includes('DELETE_INCIDENT'));
  });

  it('cuerpo con datos: 400 sin cola', async () => {
    const { service, queue } = setup();
    await assert.rejects(service.deleteIncident(I_OPEN, { force: true }), ValidationError);
    assert.equal(queue.enqueueCalls, 0);
  });

  it('reintento ambiguo de una eliminación confirmada: 404', async () => {
    const { service, graph } = setup({ dbOptions: { replayWrite: true } });
    await assert.rejects(service.deleteIncident(I_OPEN), httpError(NotFoundError, M.NOT_FOUND));
    assert.equal(graph.incidents.has(I_OPEN), false);
  });

  it('escritura protegida sin filas: 409 STATE_CHANGED', async () => {
    const { service } = setup({
      onRun: scriptedQueries({
        [Q.GET_INCIDENT_STATE]: () => [{ status: 'open', technicianIds: [], occurredOn: 1, assignedTo: 0, relationships: 1 }],
        [Q.DELETE_INCIDENT]: () => [],
      }),
    });
    await assert.rejects(service.deleteIncident(I_OPEN), httpError(ConflictError, M.STATE_CHANGED));
  });
});

describe('errores dentro de la transacción (reversión)', () => {
  /**
   * Doble transaccional: executeWrite toma una copia del grafo simulado y la
   * restaura si la función transaccional lanza un error, como hace el driver al
   * revertir. Prueba que el servicio lanza sus 404/409 DENTRO de la transacción
   * (también después de escribir), no que Neo4j revierta: eso es del driver.
   */
  function transactionalSetup(onRunOverride) {
    const graph = createIncidentGraph(initialGraph());
    const keys = ['incidents', 'occurredOn', 'assignedTo'];
    const snapshot = () => Object.fromEntries(keys.map((k) =>
      [k, new Map([...graph[k]].map(([id, v]) => [id, typeof v === 'object' ? { ...v } : v]))]));
    const restore = (copy) => keys.forEach((k) => {
      graph[k].clear();
      for (const [id, v] of copy[k]) graph[k].set(id, v);
    });
    const db = createFakeDb({ onRun: (q, p) => onRunOverride(q, p) ?? graph.onRun(q, p) });
    let rollbacks = 0;
    const openSession = () => {
      const session = db.openSession();
      return {
        async executeWrite(work, config) {
          const before = snapshot();
          try {
            return await session.executeWrite(work, config);
          } catch (error) {
            restore(before);
            rollbacks += 1;
            throw error;
          }
        },
        executeRead: (work, config) => session.executeRead(work, config),
        close: () => session.close(),
      };
    };
    const service = createIncidentService({ openSession, writeQueue: new WriteQueue() }).forActor(TEST_ACTOR);
    return { service, graph, rollbacks: () => rollbacks };
  }

  it('409 tras una escritura aplicada (lectura final sin filas): la edición, la transición y la asignación se revierten', async () => {
    const { service, graph, rollbacks } = transactionalSetup((q) => (q === Q.FIND_INCIDENT_BY_ID ? [] : undefined));
    const before = { ...graph.incidents.get(I_PROGRESS) };

    await assert.rejects(service.updateIncident(I_PROGRESS, { title: 'x' }), httpError(ConflictError, M.STATE_CHANGED));
    await assert.rejects(service.resolveIncident(I_PROGRESS), httpError(ConflictError, M.STATE_CHANGED));
    await assert.rejects(service.assignTechnician(I_PROGRESS, { technicianId: TEC_B }), httpError(ConflictError, M.STATE_CHANGED));

    assert.deepEqual(graph.incidents.get(I_PROGRESS), before);
    assert.equal(graph.assignedTo.has(I_PROGRESS), false);
    assert.equal(rollbacks(), 3);
  });

  it('404 de elemento al crear: ningún nodo ni relación', async () => {
    const { service, graph, rollbacks } = transactionalSetup(() => undefined);
    const size = graph.incidents.size;
    await assert.rejects(service.createIncident({ title: 'x', severity: 'low', elementId: EL_MISSING }), NotFoundError);
    assert.equal(graph.incidents.size, size);
    assert.equal(graph.occurredOn.size, size);
    assert.equal(rollbacks(), 1);
  });

  it('cada incidente creado tiene exactamente un elemento y PATCH no puede cambiarlo', async () => {
    const { service, graph } = transactionalSetup(() => undefined);
    const created = await service.createIncident({ title: 'x', severity: 'low', elementId: EL_ACTIVE });
    assert.equal(graph.occurredOn.get(created.id), EL_ACTIVE);
    await assert.rejects(service.updateIncident(created.id, { elementId: EL_INACTIVE }), ValidationError);
    await assert.rejects(service.updateIncident(created.id, { status: 'closed' }), ValidationError);
    assert.equal(graph.occurredOn.get(created.id), EL_ACTIVE);
    assert.equal(graph.incidents.get(created.id).status, 'open');
  });
});

describe('concurrencia en una instancia (cola global real)', () => {
  it('dos transiciones simultáneas del mismo incidente: una se aplica y la otra recibe 409', async () => {
    const { service, graph } = setup();
    const results = await Promise.allSettled([service.startIncident(I_OPEN), service.startIncident(I_OPEN)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.ok(results.find((r) => r.status === 'rejected').reason instanceof ConflictError);
    assert.equal(graph.incidents.get(I_OPEN).status, 'in_progress');
  });

  it('dos asignaciones simultáneas: se serializan y queda exactamente un técnico', async () => {
    const { service, graph } = setup();
    const results = await Promise.allSettled([
      service.assignTechnician(I_PROGRESS, { technicianId: TEC_A }),
      service.assignTechnician(I_PROGRESS, { technicianId: TEC_B }),
    ]);
    assert.ok(results.every((r) => r.status === 'fulfilled'));
    assert.equal(graph.assignedTo.get(I_PROGRESS), TEC_B); // FIFO: la última en entrar gana
  });

  it('edición simultánea con eliminación: la eliminación primero deja la edición en 404', async () => {
    const { service, graph } = setup();
    const [deleted, updated] = await Promise.allSettled([
      service.deleteIncident(I_OPEN),
      service.updateIncident(I_OPEN, { title: 'x' }),
    ]);
    assert.equal(deleted.status, 'fulfilled');
    assert.ok(updated.reason instanceof NotFoundError);
    assert.equal(graph.incidents.has(I_OPEN), false);
  });

  it('nunca hay dos transacciones de escritura a la vez', async () => {
    let active = 0;
    let maxActive = 0;
    const graph = createIncidentGraph(initialGraph());
    const db = createFakeDb({ onRun: graph.onRun });
    const slowOpen = () => {
      const session = db.openSession();
      return {
        ...session,
        async executeWrite(work, config) {
          active += 1;
          maxActive = Math.max(maxActive, active);
          await new Promise((resolve) => setImmediate(resolve));
          try { return await session.executeWrite(work, config); } finally { active -= 1; }
        },
        close: () => session.close(),
      };
    };
    const service = createIncidentService({ openSession: slowOpen, writeQueue: new WriteQueue() }).forActor(TEST_ACTOR);
    await Promise.allSettled([
      service.startIncident(I_OPEN),
      service.updateIncident(I_PROGRESS, { title: 'y' }),
      service.createIncident({ title: 'z', severity: 'low', elementId: EL_ACTIVE }),
      service.assignTechnician(I_PROGRESS, { technicianId: TEC_B }),
    ]);
    assert.equal(maxActive, 1);
  });

  it('un error de Neo4j se propaga, la sesión se cierra y la cola sigue funcionando', async () => {
    const failure = Object.assign(new Error('fallo interno con datos sensibles'), { code: 'Neo.TransientError.X' });
    const queue = spyQueue();
    const { service, db } = setup({ queue, dbOptions: { failWith: failure } });
    await assert.rejects(service.startIncident(I_OPEN), (e) => e === failure);
    assert.equal(db.calls.sessionsClosed, db.calls.sessionsOpened);
    const ok = setup({ queue });
    assert.equal((await ok.service.startIncident(I_OPEN)).status, 'in_progress');
  });
});
