import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ConflictError, NotFoundError, ValidationError } from '../../src/errors/http-errors.js';
import { NEO4J_WRITE_TRANSACTION_TIMEOUT_MS, WriteQueue } from '../../src/infrastructure/write-queue.js';
import { TECHNICIAN_QUERIES as Q } from '../../src/repositories/technician.repository.js';
import { createTechnicianService, TECHNICIAN_MESSAGES as M } from '../../src/services/technician.service.js';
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
  const service = createTechnicianService({ openSession: db.openSession, writeQueue: queue });
  return { service, db, store, queue };
}

const queriesRun = (db) => db.calls.runs.map((r) => Object.keys(Q).find((k) => Q[k] === r.query) ?? 'LIST');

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
    assert.deepEqual(queriesRun(db), ['EMAIL_IN_USE', 'CREATE_TECHNICIAN']);
    assert.equal(store.technicians.size, 4);
  });

  it('sin email no comprueba unicidad', async () => {
    const { service, db } = setup();
    await service.createTechnician({ name: 'Dani' });
    assert.deepEqual(queriesRun(db), ['CREATE_TECHNICIAN']);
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
