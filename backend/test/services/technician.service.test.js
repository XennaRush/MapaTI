import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { AUDIT_QUERIES } from '../../src/repositories/audit.repository.js';
import { ConflictError, NotFoundError, ValidationError } from '../../src/errors/http-errors.js';
import { NEO4J_WRITE_TRANSACTION_TIMEOUT_MS, WriteQueue } from '../../src/infrastructure/write-queue.js';
import { TECHNICIAN_QUERIES as Q } from '../../src/repositories/technician.repository.js';
import { createTechnicianService, TECHNICIAN_MESSAGES as M } from '../../src/services/technician.service.js';
import { TEST_ACTOR } from '../helpers/test-actor.js';
import { createFakeDb, scriptedQueries } from '../helpers/fake-neo4j.js';
import { createTechnicianStore } from '../helpers/fake-technician-store.js';

/**
 * Servicio de técnicos con Neo4j simulado (semántica ESPERADA de las
 * consultas). No demuestra el comportamiento real de Neo4j ni de su
 * restricción de unicidad de email.
 */

const ANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BETO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const WEIRD = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const MISSING = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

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

function setup({ onRun, dbOptions = {} } = {}) {
  const store = createTechnicianStore(new Map([
    [ANA, { id: ANA, name: 'Ana', active: true, email: 'ana@example.com', specialty: 'Redes' }],
    [BETO, { id: BETO, name: 'beto', active: false }],
    [WEIRD, { id: WEIRD, name: 'Zoe', active: 'yes' }],
  ]));
  const db = createFakeDb({ onRun: onRun ?? store.onRun, ...dbOptions });
  const queue = spyQueue();
  const service = createTechnicianService({ openSession: db.openSession, writeQueue: queue }).forActor(TEST_ACTOR);
  return { service, db, store, queue };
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

describe('createTechnicianService', () => {
  it('exige openSession y writeQueue', () => {
    assert.throws(() => createTechnicianService({}), TypeError);
  });
});

describe('createTechnician', () => {
  it('registra con active = true, por la cola y en una transacción con timeout', async () => {
    const { service, db, queue, store } = setup();
    const t = await service.createTechnician({ name: ' Carla ', email: ' Carla@Example.com ' });
    assert.match(t.id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(t, { id: t.id, name: 'Carla', email: 'carla@example.com', active: true });
    assert.equal(queue.enqueueCalls, 1);
    assert.equal(db.calls.executeWrite[0].config.timeout, NEO4J_WRITE_TRANSACTION_TIMEOUT_MS);
    assert.equal(db.calls.sessionsClosed, 1);
    assert.deepEqual(queriesRun(db), ['EMAIL_IN_USE', 'CREATE_TECHNICIAN', 'AUDIT_EVENT']);
    assert.equal(store.technicians.size, 4);
    // El evento solo identifica al técnico: nunca su email ni su nombre.
    const [event] = db.calls.committedAuditEvents;
    assert.deepEqual([event.action, event.resourceType, event.resourceId], ['technician.created', 'Technician', t.id]);
    assert.doesNotMatch(JSON.stringify(event), /carla/i);
  });

  it('sin email no comprueba unicidad', async () => {
    const { service, db } = setup();
    await service.createTechnician({ name: 'Dani' });
    assert.deepEqual(queriesRun(db), ['CREATE_TECHNICIAN', 'AUDIT_EVENT']);
  });

  it('email ya usado (tras normalizar): 409 sin registrar', async () => {
    const { service, db, store } = setup();
    await assert.rejects(service.createTechnician({ name: 'Otra', email: ' ANA@example.com' }),
      httpError(ConflictError, M.EMAIL_IN_USE));
    assert.equal(store.technicians.size, 3);
    assert.ok(!queriesRun(db).includes('CREATE_TECHNICIAN'));
  });

  it('la restricción de unicidad de Neo4j se traduce a 409 (solo si hay email)', async () => {
    const constraint = Object.assign(new Error('Node(1) already exists with label `Technician` and property `email`'),
      { code: 'Neo.ClientError.Schema.ConstraintValidationFailed' });
    const withEmail = setup({ dbOptions: { failWith: constraint } });
    await assert.rejects(withEmail.service.createTechnician({ name: 'X', email: 'x@y.co' }),
      httpError(ConflictError, M.EMAIL_IN_USE));
    const withoutEmail = setup({ dbOptions: { failWith: constraint } });
    await assert.rejects(withoutEmail.service.createTechnician({ name: 'X' }), (e) => e === constraint);
  });

  it('reintento ambiguo: mismo id, un solo técnico, su propio email no cuenta como duplicado', async () => {
    const { service, db, store } = setup({ dbOptions: { replayWrite: true } });
    const t = await service.createTechnician({ name: 'Eva', email: 'eva@example.com' });
    assert.equal(store.technicians.size, 4);
    const creates = db.calls.runs.filter((r) => r.query === Q.CREATE_TECHNICIAN);
    assert.equal(creates.length, 2);
    assert.equal(creates[1].params.id, t.id);
  });

  it('validación antes de la cola: sin sesión', async () => {
    const { service, db, queue } = setup();
    await assert.rejects(service.createTechnician({ name: 'X', active: false }), ValidationError);
    await assert.rejects(service.createTechnician({ name: 'X', email: 'no' }), ValidationError);
    assert.equal(queue.enqueueCalls, 0);
    assert.equal(db.calls.sessionsOpened, 0);
  });
});

describe('consultas', () => {
  it('getTechnicianById: 200/404/400, lectura fuera de la cola', async () => {
    const { service, db, queue } = setup();
    assert.deepEqual(await service.getTechnicianById(ANA.toUpperCase()),
      { id: ANA, name: 'Ana', specialty: 'Redes', email: 'ana@example.com', active: true });
    await assert.rejects(service.getTechnicianById(MISSING), httpError(NotFoundError, M.NOT_FOUND));
    await assert.rejects(service.getTechnicianById('x'), ValidationError);
    assert.equal(queue.enqueueCalls, 0);
    assert.equal(db.calls.executeRead.length, 2);
  });

  it('listTechnicians: filtros, búsqueda, orden y paginación en una lectura', async () => {
    const { service, db } = setup();
    const all = await service.listTechnicians({});
    assert.deepEqual(all.items.map((t) => t.name), ['Ana', 'beto', 'Zoe']); // sin distinguir mayúsculas
    assert.equal(all.pagination.total, 3);
    assert.equal(db.calls.executeRead.length, 1);

    assert.deepEqual((await service.listTechnicians({ active: 'false' })).items.map((t) => t.id), [BETO]);
    assert.deepEqual((await service.listTechnicians({ search: 'AN' })).items.map((t) => t.id), [ANA]);
    assert.deepEqual((await service.listTechnicians({ sortOrder: 'desc', limit: '1' })).items.map((t) => t.name), ['Zoe']);
    const outOfRange = await service.listTechnicians({ page: '5' });
    assert.deepEqual(outOfRange.items, []);
    await assert.rejects(service.listTechnicians({ email: 'x' }), ValidationError);
  });
});

describe('desactivar y reactivar (6.13)', () => {
  it('true -> false -> true; repetir: 409', async () => {
    const { service, store } = setup();
    assert.equal((await service.deactivateTechnician(ANA)).active, false);
    await assert.rejects(service.deactivateTechnician(ANA), httpError(ConflictError, M.ALREADY_INACTIVE));
    assert.equal((await service.reactivateTechnician(ANA, {})).active, true);
    await assert.rejects(service.reactivateTechnician(ANA), httpError(ConflictError, M.ALREADY_ACTIVE));
    assert.equal(store.technicians.get(ANA).email, 'ana@example.com');
  });

  it('404, active no booleano, cuerpo con datos', async () => {
    const { service, queue } = setup();
    await assert.rejects(service.deactivateTechnician(MISSING), httpError(NotFoundError, M.NOT_FOUND));
    await assert.rejects(service.deactivateTechnician(WEIRD), httpError(ConflictError, M.UNKNOWN_ACTIVE));
    const before = queue.enqueueCalls;
    await assert.rejects(service.deactivateTechnician(ANA, { active: false }), ValidationError);
    assert.equal(queue.enqueueCalls, before);
  });

  it('escritura protegida sin filas: 409 STATE_CHANGED', async () => {
    const { service } = setup({
      onRun: scriptedQueries({
        [Q.GET_TECHNICIAN_ACTIVE]: () => [{ active: true }],
        [Q.DEACTIVATE_TECHNICIAN]: () => [],
      }),
    });
    await assert.rejects(service.deactivateTechnician(ANA), httpError(ConflictError, M.STATE_CHANGED));
  });

  it('reintento ambiguo de una desactivación confirmada: 409 y queda inactivo', async () => {
    const { service, store } = setup({ dbOptions: { replayWrite: true } });
    await assert.rejects(service.deactivateTechnician(ANA), httpError(ConflictError, M.ALREADY_INACTIVE));
    assert.equal(store.technicians.get(ANA).active, false);
  });

  it('dos desactivaciones simultáneas: una 200 y otra 409', async () => {
    const { service } = setup();
    const results = await Promise.allSettled([service.deactivateTechnician(ANA), service.deactivateTechnician(ANA)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  });
});

describe('updateTechnician (PATCH, 6.12)', () => {
  const CONSTRAINT = () => Object.assign(new Error('Node(1) already exists with label `Technician` and property `email` = [secret]'),
    { code: 'Neo.ClientError.Schema.ConstraintValidationFailed' });

  it('cada campo por separado; los omitidos se conservan; active no cambia', async () => {
    const { service, store } = setup();
    assert.deepEqual(await service.updateTechnician(ANA, { name: ' Ana Pérez ' }),
      { id: ANA, name: 'Ana Pérez', specialty: 'Redes', email: 'ana@example.com', active: true });
    assert.deepEqual(await service.updateTechnician(ANA, { specialty: 'Bases de datos' }),
      { id: ANA, name: 'Ana Pérez', specialty: 'Bases de datos', email: 'ana@example.com', active: true });
    assert.deepEqual(await service.updateTechnician(ANA, { email: ' Ana.P@Example.com ' }),
      { id: ANA, name: 'Ana Pérez', specialty: 'Bases de datos', email: 'ana.p@example.com', active: true });
    assert.equal(store.technicians.get(ANA).active, true);
  });

  it('actualización combinada y eliminación de specialty y email (null o en blanco)', async () => {
    const { service, store } = setup();
    const t = await service.updateTechnician(ANA, { name: 'A', specialty: null, email: '  ' });
    assert.deepEqual(t, { id: ANA, name: 'A', active: true });
    assert.ok(!('specialty' in store.technicians.get(ANA)) && !('email' in store.technicians.get(ANA)));
  });

  it('técnico inactivo: se edita y sigue inactivo (no se reactiva)', async () => {
    const { service } = setup();
    assert.deepEqual(await service.updateTechnician(BETO, { specialty: 'Redes' }),
      { id: BETO, name: 'beto', specialty: 'Redes', active: false });
  });

  it('por la cola, en una transacción con timeout y cerrando la sesión', async () => {
    const { service, db, queue } = setup();
    await service.updateTechnician(ANA, { email: 'nuevo@example.com' });
    assert.equal(queue.enqueueCalls, 1);
    assert.equal(db.calls.executeWrite.length, 1);
    assert.equal(db.calls.executeWrite[0].config.timeout, NEO4J_WRITE_TRANSACTION_TIMEOUT_MS);
    assert.equal(db.calls.sessionsClosed, 1);
    assert.deepEqual(queriesRun(db), ['GET_TECHNICIAN_ACTIVE', 'EMAIL_IN_USE', 'UPDATE_TECHNICIAN', 'AUDIT_EVENT']);
    assert.deepEqual(db.calls.runs.at(-2).params, { id: ANA, changes: { email: 'nuevo@example.com' } });
    assert.doesNotMatch(JSON.stringify(db.calls.auditEvents), /nuevo@example\.com/, 'el email no llega al evento');
  });

  it('email de otro técnico (tras normalizar): 409 sin escribir', async () => {
    const { service, db, store } = setup();
    await assert.rejects(service.updateTechnician(BETO, { name: 'Beto', email: ' ANA@Example.com ' }),
      httpError(ConflictError, M.EMAIL_IN_USE));
    assert.ok(!queriesRun(db).includes('UPDATE_TECHNICIAN'));
    assert.equal(store.technicians.get(BETO).name, 'beto');
  });

  it('su propio email (sin cambios) es válido; eliminarlo no comprueba unicidad', async () => {
    const { service, db } = setup();
    assert.equal((await service.updateTechnician(ANA, { email: 'ANA@example.com' })).email, 'ana@example.com');
    const before = db.calls.runs.length;
    await service.updateTechnician(ANA, { email: null });
    assert.deepEqual(queriesRun(db).slice(before), ['GET_TECHNICIAN_ACTIVE', 'UPDATE_TECHNICIAN', 'AUDIT_EVENT']);
  });

  it('sin cambios efectivos: se acepta (como Element) y devuelve el técnico', async () => {
    const { service } = setup();
    assert.deepEqual(await service.updateTechnician(ANA, { name: 'Ana', specialty: 'Redes' }),
      { id: ANA, name: 'Ana', specialty: 'Redes', email: 'ana@example.com', active: true });
  });

  it('la restricción technician_email_unique de Neo4j se traduce a 409 sin detalles internos (solo si se envía email)', async () => {
    const constraint = CONSTRAINT();
    const withEmail = setup({ dbOptions: { failWith: constraint } });
    await assert.rejects(withEmail.service.updateTechnician(ANA, { email: 'x@y.co' }), (e) => {
      assert.ok(e instanceof ConflictError);
      assert.equal(e.message, M.EMAIL_IN_USE);
      assert.doesNotMatch(e.message, /secret|Node\(/);
      return true;
    });
    const withoutEmail = setup({ dbOptions: { failWith: CONSTRAINT() } });
    await assert.rejects(withoutEmail.service.updateTechnician(ANA, { name: 'X' }), (e) => e.code === constraint.code);
    const removing = setup({ dbOptions: { failWith: CONSTRAINT() } });
    await assert.rejects(removing.service.updateTechnician(ANA, { email: null }), (e) => !(e instanceof ConflictError));
  });

  it('restricción de unicidad en la propia escritura (carrera entre comprobación y escritura): 409', async () => {
    const { service } = setup({
      onRun: scriptedQueries({
        [Q.GET_TECHNICIAN_ACTIVE]: () => [{ active: true }],
        [Q.EMAIL_IN_USE]: () => [{ inUse: false }],
        [Q.UPDATE_TECHNICIAN]: () => { throw CONSTRAINT(); },
      }),
    });
    await assert.rejects(service.updateTechnician(ANA, { email: 'carrera@example.com' }), httpError(ConflictError, M.EMAIL_IN_USE));
  });

  it('técnico inexistente: 404 sin escribir ni comprobar email; borrado entre lectura y escritura: 404', async () => {
    const { service, db } = setup();
    await assert.rejects(service.updateTechnician(MISSING, { email: 'ana@example.com' }), httpError(NotFoundError, M.NOT_FOUND));
    assert.deepEqual(queriesRun(db), ['GET_TECHNICIAN_ACTIVE']);
    const vanished = setup({
      onRun: scriptedQueries({ [Q.GET_TECHNICIAN_ACTIVE]: () => [{ active: true }], [Q.UPDATE_TECHNICIAN]: () => [] }),
    });
    await assert.rejects(vanished.service.updateTechnician(ANA, { name: 'X' }), httpError(NotFoundError, M.NOT_FOUND));
  });

  it('validación antes de la cola: sin sesión ni turno', async () => {
    const { service, db, queue } = setup();
    for (const body of [{}, { active: false }, { name: '' }, { email: 'no' }, { id: ANA }, { updatedAt: 'x' }, null]) {
      await assert.rejects(service.updateTechnician(ANA, body), ValidationError);
    }
    await assert.rejects(service.updateTechnician('x', { name: 'A' }), ValidationError);
    assert.equal(queue.enqueueCalls, 0);
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('error inesperado: se propaga, la sesión se cierra y la cola queda libre', async () => {
    const boom = new Error('fallo de Neo4j');
    const { service, db, queue } = setup({ dbOptions: { failWith: boom } });
    await assert.rejects(service.updateTechnician(ANA, { name: 'X' }), (e) => e === boom);
    assert.equal(db.calls.sessionsClosed, 1);
    assert.equal(queue.enqueueCalls, 1);
  });

  it('reintento del driver (executeWrite repetida): idempotente, mismo resultado', async () => {
    const { service, db, store } = setup({ dbOptions: { replayWrite: true } });
    const t = await service.updateTechnician(ANA, { name: 'Ana P.', email: 'ana.p@example.com' });
    assert.deepEqual(t, { id: ANA, name: 'Ana P.', specialty: 'Redes', email: 'ana.p@example.com', active: true });
    assert.equal(db.calls.runs.filter((r) => r.query === Q.UPDATE_TECHNICIAN).length, 2);
    assert.equal(store.technicians.size, 3);
  });

  it('ediciones concurrentes: serializadas por la cola; gana la última', async () => {
    const { service, store } = setup();
    await Promise.all([service.updateTechnician(ANA, { name: 'Uno' }), service.updateTechnician(ANA, { name: 'Dos' })]);
    assert.equal(store.technicians.get(ANA).name, 'Dos');
  });
});
