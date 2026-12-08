import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { AUDIT_QUERIES } from '../../src/repositories/audit.repository.js';
import { ConflictError, NotFoundError, ValidationError } from '../../src/errors/http-errors.js';
import { NEO4J_WRITE_TRANSACTION_TIMEOUT_MS, WriteQueue, WriteQueueFullError } from '../../src/infrastructure/write-queue.js';
import { RELATIONSHIP_QUERIES as Q } from '../../src/repositories/relationship.repository.js';
import {
  canonicalConnectionPair,
  createRelationshipService,
  RELATIONSHIP_MESSAGES as M,
} from '../../src/services/relationship.service.js';
import { TEST_ACTOR } from '../helpers/test-actor.js';
import { createFakeDb, scriptedQueries } from '../helpers/fake-neo4j.js';
import { createRelationshipGraph } from '../helpers/fake-relationship-graph.js';

/**
 * Pruebas del servicio con Neo4j simulado. El grafo en memoria
 * (fake-relationship-graph.js) responde con la semántica ESPERADA de cada
 * consulta: estas pruebas verifican las decisiones del servicio y su uso de la
 * cola y las transacciones, no lo que Neo4j calcularía o almacenaría.
 */

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const D = '44444444-4444-4444-8444-444444444444';
const MISSING = '99999999-9999-4999-8999-999999999999';

const ELEMENTS = [
  { id: A, name: 'Portal Web', kind: 'application', status: 'active' },
  { id: B, name: 'BD Clientes', kind: 'database', status: 'active' },
  { id: C, name: 'nas-01', kind: 'storage', status: 'active' },
  { id: D, name: 'Switch principal', kind: 'switch', status: 'inactive' },
];

/** Cola real con registro de llamadas a enqueue. */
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

function setup({ graph: graphInput = {}, onRun, dbOptions = {}, queue = spyQueue() } = {}) {
  const graph = createRelationshipGraph({ elements: ELEMENTS, ...graphInput });
  const db = createFakeDb({ onRun: onRun ?? graph.onRun, ...dbOptions });
  const service = createRelationshipService({ openSession: db.openSession, writeQueue: queue }).forActor(TEST_ACTOR);
  return { service, db, graph, queue };
}

/** Consultas ejecutadas, por nombre; el alta del AuditEvent aparece como 'AUDIT_EVENT'. */
const queriesRun = (db) => db.calls.runs.map((r) => (r.query === AUDIT_QUERIES.CREATE_AUDIT_EVENT ? 'AUDIT_EVENT' : Object.keys(Q).find((k) => Q[k] === r.query)));

/** Comprueba el tipo y el mensaje exacto de un error HTTP. */
function httpError(Type, message) {
  return (error) => {
    assert.ok(error instanceof Type, `se esperaba ${Type.name}, llegó ${error?.name}: ${error?.message}`);
    if (message !== undefined) assert.equal(error.message, message);
    return true;
  };
}

describe('createRelationshipService', () => {
  it('exige openSession y writeQueue', () => {
    assert.throws(() => createRelationshipService({}), TypeError);
    assert.throws(() => createRelationshipService({ openSession: () => ({}) }), TypeError);
  });
});

describe('canonicalConnectionPair', () => {
  it('ordena del UUID menor al mayor, sea cual sea el orden de entrada', () => {
    assert.deepEqual(canonicalConnectionPair(A, B), { lowId: A, highId: B });
    assert.deepEqual(canonicalConnectionPair(B, A), { lowId: A, highId: B });
    assert.deepEqual(
      canonicalConnectionPair('f0000000-0000-4000-8000-000000000000', '0f000000-0000-4000-8000-000000000000'),
      { lowId: '0f000000-0000-4000-8000-000000000000', highId: 'f0000000-0000-4000-8000-000000000000' },
    );
  });
});

describe('DEPENDS_ON: createDependency', () => {
  it('crea dependiente -> requerido: comprobaciones y escritura en una sola transacción, en orden', async () => {
    const { service, db, graph, queue } = setup();
    const result = await service.createDependency(A, { requiredId: B });

    assert.deepEqual(result, { dependentId: A, requiredId: B });
    assert.deepEqual(graph.deps, [{ from: A, to: B }]);
    // El AuditEvent se escribe al final, en la misma transacción.
    assert.deepEqual(queriesRun(db), ['GET_PAIR_STATE', 'DEPENDENCY_EXISTS', 'WOULD_CREATE_CYCLE', 'CREATE_DEPENDENCY', 'AUDIT_EVENT']);
    assert.deepEqual(db.calls.runs[0].params, { firstId: A, secondId: B });
    for (const run of db.calls.runs.slice(1, -1)) assert.deepEqual(run.params, { fromId: A, toId: B });
    assert.equal(db.calls.committedAuditEvents.length, 1);
    assert.deepEqual({ ...db.calls.committedAuditEvents[0], id: 'x' }, {
      id: 'x', actorId: TEST_ACTOR.actorId, requestId: TEST_ACTOR.requestId,
      action: 'dependency.created', resourceType: 'Dependency', resourceId: `${A}:${B}`, outcome: 'success',
    });
    assert.equal(queue.enqueueCalls, 1);
    assert.equal(db.calls.executeWrite.length, 1);
    assert.equal(db.calls.executeWrite[0].config.timeout, NEO4J_WRITE_TRANSACTION_TIMEOUT_MS);
    assert.equal(db.calls.sessionsClosed, 1);
  });

  it('normaliza los UUID a minúsculas antes de consultar', async () => {
    const { service, db } = setup();
    await service.createDependency(A.toUpperCase(), { requiredId: B.toUpperCase() });
    assert.deepEqual(db.calls.runs[0].params, { firstId: A, secondId: B });
  });

  it('409 si la dependencia ya existe; no comprueba ciclos ni escribe', async () => {
    const { service, db, graph } = setup({ graph: { dependsOn: [[A, B]] } });
    await assert.rejects(service.createDependency(A, { requiredId: B }), httpError(ConflictError, M.DEPENDENCY_EXISTS));
    assert.deepEqual(queriesRun(db), ['GET_PAIR_STATE', 'DEPENDENCY_EXISTS']);
    assert.equal(graph.deps.length, 1);
  });

  it('la dependencia inversa no es un duplicado: es un ciclo directo (409)', async () => {
    const { service, db, graph } = setup({ graph: { dependsOn: [[B, A]] } });
    await assert.rejects(service.createDependency(A, { requiredId: B }), httpError(ConflictError, M.CYCLE));
    assert.deepEqual(queriesRun(db), ['GET_PAIR_STATE', 'DEPENDENCY_EXISTS', 'WOULD_CREATE_CYCLE']);
    assert.deepEqual(graph.deps, [{ from: B, to: A }]);
  });

  it('409 por ciclo indirecto de varios nodos (B -> C -> A, se pide A -> B)', async () => {
    const { service, graph } = setup({ graph: { dependsOn: [[B, C], [C, A]] } });
    await assert.rejects(service.createDependency(A, { requiredId: B }), httpError(ConflictError, M.CYCLE));
    assert.equal(graph.deps.length, 2);
  });

  it('el ciclo se detecta aunque la ruta pase por un elemento inactivo (6.3)', async () => {
    const { service } = setup({ graph: { dependsOn: [[B, D], [D, A]] } });
    await assert.rejects(service.createDependency(A, { requiredId: B }), httpError(ConflictError, M.CYCLE));
  });

  it('una ruta en el mismo sentido no es un ciclo: A -> C -> B permite A -> B', async () => {
    const { service, graph } = setup({ graph: { dependsOn: [[A, C], [C, B]] } });
    await service.createDependency(A, { requiredId: B });
    assert.equal(graph.deps.length, 3);
  });

  for (const [caso, value] of [['null', null], ['texto', 'false'], ['número', 0], ['sin filas', undefined]]) {
    it(`409 si la comprobación de ciclos no devuelve exactamente false (${caso}); no escribe`, async () => {
      const { service, db } = setup({
        onRun: scriptedQueries({
          [Q.GET_PAIR_STATE]: () => [{ firstExists: true, firstStatus: 'active', secondExists: true, secondStatus: 'active' }],
          [Q.DEPENDENCY_EXISTS]: () => [{ alreadyExists: false }],
          [Q.WOULD_CREATE_CYCLE]: () => (value === undefined ? [] : [{ wouldCreateCycle: value }]),
        }),
      });
      await assert.rejects(service.createDependency(A, { requiredId: B }), httpError(ConflictError, M.CYCLE_UNVERIFIED));
      assert.ok(!queriesRun(db).includes('CREATE_DEPENDENCY'));
    });
  }

  it('409 si la escritura protegida no devuelve fila (el estado cambió)', async () => {
    const { service } = setup({
      onRun: scriptedQueries({
        [Q.GET_PAIR_STATE]: () => [{ firstExists: true, firstStatus: 'active', secondExists: true, secondStatus: 'active' }],
        [Q.DEPENDENCY_EXISTS]: () => [{ alreadyExists: false }],
        [Q.WOULD_CREATE_CYCLE]: () => [{ wouldCreateCycle: false }],
        [Q.CREATE_DEPENDENCY]: () => [],
      }),
    });
    await assert.rejects(service.createDependency(A, { requiredId: B }), httpError(ConflictError, M.STATE_CHANGED));
  });

  it('409 si la comprobación de duplicados no encuentra los nodos (estado cambiado)', async () => {
    const { service, db } = setup({
      onRun: scriptedQueries({
        [Q.GET_PAIR_STATE]: () => [{ firstExists: true, firstStatus: 'active', secondExists: true, secondStatus: 'active' }],
        [Q.DEPENDENCY_EXISTS]: () => [],
      }),
    });
    await assert.rejects(service.createDependency(A, { requiredId: B }), httpError(ConflictError, M.STATE_CHANGED));
    assert.deepEqual(queriesRun(db), ['GET_PAIR_STATE', 'DEPENDENCY_EXISTS']);
  });

  it('404 si no existe el dependiente o el requerido; no sigue comprobando', async () => {
    const first = setup();
    await assert.rejects(first.service.createDependency(MISSING, { requiredId: B }), httpError(NotFoundError, M.ELEMENT_NOT_FOUND));
    assert.deepEqual(queriesRun(first.db), ['GET_PAIR_STATE']);
    const second = setup();
    await assert.rejects(second.service.createDependency(A, { requiredId: MISSING }), httpError(NotFoundError, M.REQUIRED_NOT_FOUND));
    assert.deepEqual(queriesRun(second.db), ['GET_PAIR_STATE']);
  });

  it('409 si el dependiente o el requerido está inactivo (6.6)', async () => {
    const first = setup();
    await assert.rejects(first.service.createDependency(D, { requiredId: B }), httpError(ConflictError, M.DEPENDENT_INACTIVE));
    const second = setup();
    await assert.rejects(second.service.createDependency(A, { requiredId: D }), httpError(ConflictError, M.REQUIRED_INACTIVE));
    assert.deepEqual(queriesRun(second.db), ['GET_PAIR_STATE']);
    assert.equal(second.graph.deps.length, 0);
  });

  it('409 si el estado almacenado no es válido', async () => {
    const { service } = setup({ graph: { elements: [...ELEMENTS.slice(1), { ...ELEMENTS[0], status: 'retired' }] } });
    await assert.rejects(service.createDependency(A, { requiredId: B }), httpError(ConflictError, M.INVALID_STATE));
  });

  for (const [caso, rawId, body] of [
    ['UUID de la ruta no válido', 'no-uuid', { requiredId: B }],
    ['requiredId ausente', A, {}],
    ['campo desconocido', A, { requiredId: B, extra: true }],
    ['autorrelación', A, { requiredId: A.toUpperCase() }],
    ['cuerpo no objeto', A, [B]],
  ]) {
    it(`400 (${caso}) antes de la cola: no ocupa la cola ni abre sesión`, async () => {
      const { service, db, queue } = setup();
      await assert.rejects(service.createDependency(rawId, body), ValidationError);
      assert.equal(queue.enqueueCalls, 0);
      assert.equal(db.calls.sessionsOpened, 0);
    });
  }
});

describe('DEPENDS_ON: deleteDependency', () => {
  it('elimina solo la relación dirigida y no devuelve contenido', async () => {
    const { service, db, graph, queue } = setup({ graph: { dependsOn: [[A, B], [B, C]] } });
    assert.equal(await service.deleteDependency(A, B), undefined);
    assert.deepEqual(graph.deps, [{ from: B, to: C }]);
    assert.deepEqual(queriesRun(db), ['GET_PAIR_STATE', 'DELETE_DEPENDENCY', 'AUDIT_EVENT']);
    assert.deepEqual(db.calls.runs[1].params, { fromId: A, toId: B });
    assert.equal(db.calls.committedAuditEvents[0].action, 'dependency.deleted');
    assert.equal(db.calls.committedAuditEvents[0].resourceId, `${A}:${B}`);
    assert.equal(queue.enqueueCalls, 1);
    assert.equal(db.calls.sessionsClosed, 1);
  });

  it('404 si la dependencia no existe (la inversa no cuenta)', async () => {
    const { service, graph } = setup({ graph: { dependsOn: [[B, A]] } });
    await assert.rejects(service.deleteDependency(A, B), httpError(NotFoundError, M.DEPENDENCY_NOT_FOUND));
    assert.equal(graph.deps.length, 1);
  });

  it('404 si alguno de los elementos no existe', async () => {
    await assert.rejects(setup().service.deleteDependency(MISSING, B), httpError(NotFoundError, M.ELEMENT_NOT_FOUND));
    await assert.rejects(setup().service.deleteDependency(A, MISSING), httpError(NotFoundError, M.REQUIRED_NOT_FOUND));
  });

  it('se permite aunque algún elemento esté inactivo (6.15)', async () => {
    const { service, graph } = setup({ graph: { dependsOn: [[D, A], [A, D]] } });
    await service.deleteDependency(D, A);
    await service.deleteDependency(A, D);
    assert.equal(graph.deps.length, 0);
  });

  it('400 antes de la cola: UUID no válido, autorrelación o datos en el cuerpo', async () => {
    const { service, db, queue } = setup();
    await assert.rejects(service.deleteDependency(A, 'x'), ValidationError);
    await assert.rejects(service.deleteDependency(A, A), ValidationError);
    await assert.rejects(service.deleteDependency(A, B, { force: true }), ValidationError);
    assert.equal(queue.enqueueCalls, 0);
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('acepta un cuerpo vacío ({})', async () => {
    const { service } = setup({ graph: { dependsOn: [[A, B]] } });
    await service.deleteDependency(A, B, {});
  });
});

describe('DEPENDS_ON: listDependencies', () => {
  it('devuelve salientes (dependsOn) y entrantes (dependents), con vecinos inactivos y orden estable', async () => {
    const { service, db, queue } = setup({ graph: { dependsOn: [[A, C], [A, B], [D, A]] } });
    const result = await service.listDependencies(A.toUpperCase());

    assert.deepEqual(result, {
      elementId: A,
      dependsOn: [
        { id: B, name: 'BD Clientes', kind: 'database', status: 'active' },
        { id: C, name: 'nas-01', kind: 'storage', status: 'active' },
      ],
      dependents: [{ id: D, name: 'Switch principal', kind: 'switch', status: 'inactive' }],
    });
    assert.deepEqual(db.calls.runs.map((r) => r.query), [Q.LIST_DEPENDENCIES]);
    assert.deepEqual(db.calls.runs[0].params, { id: A });
    assert.equal(db.calls.executeRead.length, 1);
    assert.equal(db.calls.executeWrite.length, 0);
    assert.equal(queue.enqueueCalls, 0, 'las lecturas no pasan por la cola');
    assert.equal(db.calls.sessionsClosed, 1);
  });

  it('listas vacías si no tiene dependencias', async () => {
    assert.deepEqual(await setup().service.listDependencies(B), { elementId: B, dependsOn: [], dependents: [] });
  });

  it('404 si el elemento no existe; 400 si el UUID no es válido', async () => {
    const { service, db } = setup();
    await assert.rejects(service.listDependencies(MISSING), httpError(NotFoundError, M.ELEMENT_NOT_FOUND));
    assert.equal(db.calls.sessionsClosed, 1);
    await assert.rejects(service.listDependencies('x'), ValidationError);
    assert.equal(db.calls.sessionsOpened, 1);
  });
});

describe('CONNECTED_TO: createConnection', () => {
  it('almacena del UUID menor al mayor y responde con la perspectiva de la petición', async () => {
    const { service, db, graph } = setup();
    const result = await service.createConnection(B, { elementId: A });

    assert.deepEqual(result, { elementId: B, connectedElementId: A });
    assert.deepEqual(graph.conns, [{ from: A, to: B }]);
    assert.deepEqual(queriesRun(db), ['GET_PAIR_STATE', 'CONNECTION_EXISTS', 'CREATE_CONNECTION', 'AUDIT_EVENT']);
    // Id de la conexión: los dos UUID ordenados, sea cual sea el orden de la petición.
    assert.equal(db.calls.committedAuditEvents[0].action, 'connection.created');
    assert.equal(db.calls.committedAuditEvents[0].resourceId, [A, B].sort().join(':'));
    assert.deepEqual(db.calls.runs[0].params, { firstId: B, secondId: A });
    assert.deepEqual(db.calls.runs[1].params, { lowId: A, highId: B });
    assert.deepEqual(db.calls.runs[2].params, { lowId: A, highId: B });
    assert.equal(db.calls.executeWrite.length, 1);
  });

  it('el orden de la petición no cambia lo almacenado', async () => {
    const forward = setup();
    await forward.service.createConnection(A, { elementId: B });
    const reverse = setup();
    await reverse.service.createConnection(B, { elementId: A });
    assert.deepEqual(forward.graph.conns, reverse.graph.conns);
    assert.deepEqual(forward.db.calls.runs[2].params, reverse.db.calls.runs[2].params);
  });

  it('409 ante un duplicado pedido en orden inverso; no escribe', async () => {
    const { service, db, graph } = setup({ graph: { connectedTo: [[A, B]] } });
    await assert.rejects(service.createConnection(B, { elementId: A }), httpError(ConflictError, M.CONNECTION_EXISTS));
    assert.deepEqual(queriesRun(db), ['GET_PAIR_STATE', 'CONNECTION_EXISTS']);
    assert.equal(graph.conns.length, 1);
  });

  it('409 también si la conexión existente está almacenada en dirección no canónica', async () => {
    const { service, graph } = setup({ graph: { connectedTo: [[B, A]] } });
    await assert.rejects(service.createConnection(A, { elementId: B }), httpError(ConflictError, M.CONNECTION_EXISTS));
    assert.equal(graph.conns.length, 1);
  });

  it('404 si alguno de los elementos no existe', async () => {
    await assert.rejects(setup().service.createConnection(MISSING, { elementId: A }), httpError(NotFoundError, M.ELEMENT_NOT_FOUND));
    await assert.rejects(setup().service.createConnection(A, { elementId: MISSING }), httpError(NotFoundError, M.CONNECTED_NOT_FOUND));
  });

  it('409 si alguno de los elementos está inactivo (6.6)', async () => {
    const first = setup();
    await assert.rejects(first.service.createConnection(D, { elementId: A }), httpError(ConflictError, M.ELEMENT_INACTIVE_CONNECTION));
    const second = setup();
    await assert.rejects(second.service.createConnection(A, { elementId: D }), httpError(ConflictError, M.CONNECTED_INACTIVE));
    assert.equal(second.graph.conns.length, 0);
  });

  it('409 si la escritura protegida no devuelve fila o el duplicado no se puede comprobar', async () => {
    const pair = () => [{ firstExists: true, firstStatus: 'active', secondExists: true, secondStatus: 'active' }];
    const noRow = setup({
      onRun: scriptedQueries({
        [Q.GET_PAIR_STATE]: pair,
        [Q.CONNECTION_EXISTS]: () => [{ alreadyExists: false }],
        [Q.CREATE_CONNECTION]: () => [],
      }),
    });
    await assert.rejects(noRow.service.createConnection(A, { elementId: B }), httpError(ConflictError, M.STATE_CHANGED));
    const unknown = setup({
      onRun: scriptedQueries({ [Q.GET_PAIR_STATE]: pair, [Q.CONNECTION_EXISTS]: () => [] }),
    });
    await assert.rejects(unknown.service.createConnection(A, { elementId: B }), httpError(ConflictError, M.STATE_CHANGED));
  });

  it('400 antes de la cola: autorrelación, UUID no válido o cuerpo incorrecto', async () => {
    const { service, db, queue } = setup();
    await assert.rejects(service.createConnection(A, { elementId: A.toUpperCase() }), httpError(ValidationError));
    await assert.rejects(service.createConnection('x', { elementId: A }), ValidationError);
    await assert.rejects(service.createConnection(A, { elementId: 'x' }), ValidationError);
    await assert.rejects(service.createConnection(A, { connectedElementId: B }), ValidationError);
    assert.equal(queue.enqueueCalls, 0);
    assert.equal(db.calls.sessionsOpened, 0);
  });
});

describe('CONNECTED_TO: deleteConnection', () => {
  it('elimina la conexión en cualquier orden de la petición', async () => {
    const first = setup({ graph: { connectedTo: [[A, B]] } });
    await first.service.deleteConnection(A, B);
    assert.equal(first.graph.conns.length, 0);
    const second = setup({ graph: { connectedTo: [[A, B]] } });
    await second.service.deleteConnection(B, A);
    assert.equal(second.graph.conns.length, 0);
    assert.deepEqual(second.db.calls.runs[1], { query: Q.DELETE_CONNECTION, params: { elementId: B, otherId: A } });
  });

  it('404 si no existe la conexión o alguno de los elementos', async () => {
    await assert.rejects(setup().service.deleteConnection(A, B), httpError(NotFoundError, M.CONNECTION_NOT_FOUND));
    await assert.rejects(setup().service.deleteConnection(A, MISSING), httpError(NotFoundError, M.CONNECTED_NOT_FOUND));
  });

  it('se permite aunque algún elemento esté inactivo (6.15)', async () => {
    const { service, graph } = setup({ graph: { connectedTo: [[A, D]] } });
    await service.deleteConnection(D, A);
    assert.equal(graph.conns.length, 0);
  });

  it('400 antes de la cola: autorrelación o datos en el cuerpo', async () => {
    const { service, db } = setup();
    await assert.rejects(service.deleteConnection(A, A), ValidationError);
    await assert.rejects(service.deleteConnection(A, B, { x: 1 }), ValidationError);
    assert.equal(db.calls.sessionsOpened, 0);
  });
});

describe('CONNECTED_TO: listConnections', () => {
  it('devuelve los vecinos en ambas direcciones almacenadas, inactivos incluidos, en orden estable', async () => {
    const { service, db, queue } = setup({ graph: { connectedTo: [[A, C], [B, A], [A, D]] } });
    const result = await service.listConnections(A);
    assert.deepEqual(result, {
      elementId: A,
      connections: [
        { id: B, name: 'BD Clientes', kind: 'database', status: 'active' },
        { id: C, name: 'nas-01', kind: 'storage', status: 'active' },
        { id: D, name: 'Switch principal', kind: 'switch', status: 'inactive' },
      ],
    });
    assert.deepEqual(db.calls.runs, [{ query: Q.LIST_CONNECTIONS, params: { id: A } }]);
    assert.equal(queue.enqueueCalls, 0);
    assert.equal(db.calls.executeRead.length, 1);
  });

  it('lista vacía sin conexiones; 404 si el elemento no existe', async () => {
    assert.deepEqual(await setup().service.listConnections(C), { elementId: C, connections: [] });
    await assert.rejects(setup().service.listConnections(MISSING), httpError(NotFoundError, M.ELEMENT_NOT_FOUND));
  });
});

describe('relaciones: infraestructura de escritura', () => {
  it('todas las escrituras pasan por la cola y cierran la sesión, también con error', async () => {
    const { service, db, queue } = setup({ graph: { dependsOn: [[A, B]], connectedTo: [[A, C]] } });
    await service.createDependency(B, { requiredId: C });
    await assert.rejects(service.createDependency(A, { requiredId: B }), ConflictError);
    await service.deleteDependency(A, B);
    await assert.rejects(service.deleteDependency(A, B), NotFoundError);
    await service.createConnection(A, { elementId: B });
    await assert.rejects(service.createConnection(B, { elementId: A }), ConflictError);
    await service.deleteConnection(C, A);
    await assert.rejects(service.deleteConnection(C, A), NotFoundError);

    assert.equal(queue.enqueueCalls, 8);
    assert.equal(db.calls.executeWrite.length, 8);
    assert.equal(db.calls.sessionsOpened, 8);
    assert.equal(db.calls.sessionsClosed, 8);
    assert.equal(queue.getStats().active, 0);
    assert.equal(queue.getStats().failed, 4);
  });

  it('un error de la cola (503) se propaga sin abrir sesión', async () => {
    const fullQueue = { enqueue: () => Promise.reject(new WriteQueueFullError()) };
    const { service, db } = setup({ queue: fullQueue });
    for (const call of [
      () => service.createDependency(A, { requiredId: B }),
      () => service.deleteDependency(A, B),
      () => service.createConnection(A, { elementId: B }),
      () => service.deleteConnection(A, B),
    ]) {
      await assert.rejects(call(), WriteQueueFullError);
    }
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('un fallo de Neo4j se propaga tal cual (el middleware lo convierte en 500) y la sesión se cierra', async () => {
    const failure = Object.assign(new Error('fallo en neo4j+s://usuario:clave@host'), { code: 'ServiceUnavailable' });
    const { service, db } = setup({ dbOptions: { failWith: failure } });
    await assert.rejects(service.createDependency(A, { requiredId: B }), (error) => error === failure);
    await assert.rejects(service.listConnections(A), (error) => error === failure);
    assert.equal(db.calls.sessionsClosed, 2);
  });
});

/**
 * Ejecuta las operaciones en paralelo con transacciones lentas: cada consulta
 * espera un poco antes de responder, de modo que, si dos transacciones
 * pudieran solaparse, sus comprobaciones se intercalarían con sus escrituras.
 */
function slowGraphSetup({ queue, graph: graphInput = {} }) {
  const graph = createRelationshipGraph({ elements: ELEMENTS, ...graphInput });
  const db = createFakeDb({ onRun: graph.onRun });
  let running = 0;
  let maxRunning = 0;
  const openSession = () => {
    const session = db.openSession();
    const executeWrite = session.executeWrite;
    session.executeWrite = async (work, config) => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      try {
        return await executeWrite(async (tx) => work({
          run: async (query, params) => {
            await new Promise((r) => setTimeout(r, 2));
            return tx.run(query, params);
          },
        }), config);
      } finally {
        running -= 1;
      }
    };
    return session;
  };
  const service = createRelationshipService({ openSession, writeQueue: queue }).forActor(TEST_ACTOR);
  return { service, graph, maxRunning: () => maxRunning };
}

describe('relaciones: concurrencia dentro de una instancia (cola global)', () => {
  it('A -> B y B -> A en paralelo: exactamente una se crea y la otra recibe 409 por ciclo', async () => {
    const { service, graph, maxRunning } = slowGraphSetup({ queue: new WriteQueue() });
    const results = await Promise.allSettled([
      service.createDependency(A, { requiredId: B }),
      service.createDependency(B, { requiredId: A }),
    ]);

    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    const rejected = results.find((r) => r.status === 'rejected');
    assert.ok(rejected.reason instanceof ConflictError);
    assert.equal(rejected.reason.message, M.CYCLE);
    assert.equal(graph.deps.length, 1);
    assert.equal(graph.reaches(A, A) || graph.reaches(B, B), false, 'el grafo no debe contener un ciclo');
    assert.equal(maxRunning(), 1);
  });

  it('cadena de tres en paralelo (A -> B, B -> C, C -> A): nunca se cierra el ciclo', async () => {
    const { service, graph } = slowGraphSetup({ queue: new WriteQueue() });
    const results = await Promise.allSettled([
      service.createDependency(A, { requiredId: B }),
      service.createDependency(B, { requiredId: C }),
      service.createDependency(C, { requiredId: A }),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 2);
    assert.equal(graph.deps.length, 2);
    assert.ok(![A, B, C].some((id) => graph.reaches(id, id)));
  });

  it('A con B y B con A en paralelo: una sola conexión física y un 409', async () => {
    const { service, graph, maxRunning } = slowGraphSetup({ queue: new WriteQueue() });
    const results = await Promise.allSettled([
      service.createConnection(A, { elementId: B }),
      service.createConnection(B, { elementId: A }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(results.find((r) => r.status === 'rejected').reason.message, M.CONNECTION_EXISTS);
    assert.deepEqual(graph.conns, [{ from: A, to: B }]);
    assert.equal(maxRunning(), 1);
  });

  it('control: sin la cola (operaciones solapadas), las comprobaciones previas no bastan', async () => {
    // Una "cola" que ejecuta todo de inmediato reproduce el riesgo descrito en el
    // modelo (6.9): ambas comprobaciones pasan antes de que se escriba nada.
    const noQueue = { enqueue: (operation) => operation() };
    const { service, graph, maxRunning } = slowGraphSetup({ queue: noQueue });
    const results = await Promise.allSettled([
      service.createDependency(A, { requiredId: B }),
      service.createDependency(B, { requiredId: A }),
    ]);
    assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'fulfilled']);
    assert.ok(graph.reaches(A, A), 'sin serialización se forma el ciclo A -> B -> A');
    assert.equal(maxRunning(), 2);
  });
});

describe('relaciones: reintento ambiguo de executeWrite (limitación documentada)', () => {
  it('crear: si el primer intento se confirmó, el reintento ve el duplicado y responde 409', async () => {
    const { service, graph } = setup({ dbOptions: { replayWrite: true } });
    await assert.rejects(service.createDependency(A, { requiredId: B }), httpError(ConflictError, M.DEPENDENCY_EXISTS));
    assert.deepEqual(graph.deps, [{ from: A, to: B }], 'la relación sí quedó creada');

    const conn = setup({ dbOptions: { replayWrite: true } });
    await assert.rejects(conn.service.createConnection(A, { elementId: B }), httpError(ConflictError, M.CONNECTION_EXISTS));
    assert.equal(conn.graph.conns.length, 1);
  });

  it('eliminar: si el primer intento se confirmó, el reintento responde 404', async () => {
    const { service, graph } = setup({ graph: { dependsOn: [[A, B]] }, dbOptions: { replayWrite: true } });
    await assert.rejects(service.deleteDependency(A, B), httpError(NotFoundError, M.DEPENDENCY_NOT_FOUND));
    assert.equal(graph.deps.length, 0, 'la relación sí quedó eliminada');
  });
});
