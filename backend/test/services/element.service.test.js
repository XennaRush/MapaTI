import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { NotFoundError, ValidationError } from '../../src/errors/http-errors.js';
import { NEO4J_WRITE_TRANSACTION_TIMEOUT_MS, WriteQueue } from '../../src/infrastructure/write-queue.js';
import { ELEMENT_QUERIES } from '../../src/repositories/element.repository.js';
import { buildPagination, createElementService } from '../../src/services/element.service.js';
import { createElementStore, createFakeDb, fakeNode, FIXED_NOW } from '../helpers/fake-neo4j.js';

const UUID_V4_LOWER = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const EXISTING = {
  id: '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b',
  name: 'SRV-DB-01',
  kind: 'database',
  status: 'active',
  location: 'Sala 2',
  createdAt: FIXED_NOW,
  updatedAt: FIXED_NOW,
};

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

function setup({ initial = [], failWith } = {}) {
  const store = createElementStore(initial);
  const db = createFakeDb({ onRun: store.onRun, failWith });
  const queue = spyQueue();
  const service = createElementService({ openSession: db.openSession, writeQueue: queue });
  return { service, db, queue, store };
}

describe('elementService.createElement', () => {
  // Nota: los valores de status y fechas de estas respuestas vienen del doble de
  // prueba (FIXED_NOW). Prueban la serialización, no lo que Neo4j almacenaría;
  // eso lo cubren las pruebas del texto Cypher en element.repository.test.js.
  it('devuelve el elemento serializado a partir del nodo que entrega el driver (respuesta simulada)', async () => {
    const { service } = setup();
    const element = await service.createElement({
      name: 'SRV-WEB-01', kind: 'server', description: 'Servidor web', location: 'Rack 3',
    });
    assert.deepEqual(element, {
      id: element.id,
      name: 'SRV-WEB-01',
      kind: 'server',
      status: 'active',
      description: 'Servidor web',
      location: 'Rack 3',
      createdAt: '2026-12-05T10:30:00.123000000Z',
      updatedAt: '2026-12-05T10:30:00.123000000Z',
    });
  });

  it('genera en el servidor un UUID v4 en minúsculas y distinto en cada creación', async () => {
    const { service } = setup();
    const a = await service.createElement({ name: 'A', kind: 'server' });
    const b = await service.createElement({ name: 'B', kind: 'server' });
    assert.match(a.id, UUID_V4_LOWER);
    assert.match(b.id, UUID_V4_LOWER);
    assert.notEqual(a.id, b.id);
  });

  it('ejecuta CREATE_ELEMENT sin enviar status ni fechas como parámetros', async () => {
    const { service, db } = setup();
    await service.createElement({ name: 'A', kind: 'server' });
    const { query, params } = db.calls.runs[0];

    assert.equal(query, ELEMENT_QUERIES.CREATE_ELEMENT);
    // status, createdAt y updatedAt los genera la consulta (ver pruebas del repositorio).
    assert.deepEqual(Object.keys(params).sort(), ['id', 'kind', 'name', 'optional']);
  });

  it('devuelve las fechas como cadenas ISO 8601, no como objetos del driver (DateTime real del driver)', async () => {
    const { service } = setup();
    const element = await service.createElement({ name: 'A', kind: 'server' });
    for (const field of ['createdAt', 'updatedAt']) {
      assert.equal(typeof element[field], 'string');
      assert.ok(!Number.isNaN(Date.parse(element[field])));
    }
    // JSON tampoco contiene estructuras internas del driver.
    assert.doesNotMatch(JSON.stringify(element), /timeZoneOffsetSeconds|nanosecond|"low"|"high"/);
  });

  it('usa consultas parametrizadas: los datos del cliente no aparecen en el texto Cypher', async () => {
    const { service, db } = setup();
    const name = "X'}) DETACH DELETE e //";
    await service.createElement({ name, kind: 'server', description: 'desc-única-123' });
    const { query, params } = db.calls.runs[0];
    assert.ok(!query.includes(name));
    assert.ok(!query.includes('desc-única-123'));
    assert.equal(params.name, name);
    assert.deepEqual(params.optional, { description: 'desc-única-123' });
  });

  it('no envía las propiedades opcionales ausentes o en blanco', async () => {
    const { service, db } = setup();
    const element = await service.createElement({ name: 'A', kind: 'other', description: '   ', location: null });
    assert.deepEqual(db.calls.runs[0].params.optional, {});
    assert.ok(!('description' in element));
    assert.ok(!('location' in element));
  });

  it('pasa por la cola global y escribe dentro de executeWrite con timeout', async () => {
    const store = createElementStore();
    const db = createFakeDb({ onRun: store.onRun });
    const queue = spyQueue();
    let activeWhenSessionOpened;
    // La sesión debe abrirse con la cola ocupada por esta misma operación.
    const service = createElementService({
      openSession: () => {
        activeWhenSessionOpened = queue.getStats().active;
        return db.openSession();
      },
      writeQueue: queue,
    });

    await service.createElement({ name: 'A', kind: 'server' });
    assert.equal(queue.enqueueCalls, 1);
    assert.equal(activeWhenSessionOpened, 1);
    assert.equal(db.calls.executeWrite.length, 1);
    assert.equal(db.calls.executeRead.length, 0);
    assert.deepEqual(db.calls.executeWrite[0].config, { timeout: NEO4J_WRITE_TRANSACTION_TIMEOUT_MS });
    assert.equal(queue.getStats().active, 0);
  });

  it('serializa las creaciones concurrentes: nunca dos escrituras a la vez', async () => {
    const store = createElementStore();
    const db = createFakeDb({ onRun: store.onRun });
    let running = 0;
    let maxRunning = 0;
    const slowOpen = () => {
      const session = db.openSession();
      const executeWrite = session.executeWrite;
      session.executeWrite = async (work, config) => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((r) => setTimeout(r, 5));
        try {
          return await executeWrite(work, config);
        } finally {
          running -= 1;
        }
      };
      return session;
    };
    const service = createElementService({ openSession: slowOpen, writeQueue: new WriteQueue() });

    const created = await Promise.all(
      Array.from({ length: 5 }, (_, i) => service.createElement({ name: `E${i}`, kind: 'server' })),
    );
    assert.equal(created.length, 5);
    assert.equal(maxRunning, 1);
    assert.equal(db.calls.sessionsClosed, 5);
  });

  it('valida antes de entrar en la cola: datos inválidos no ocupan la cola ni abren sesión', async () => {
    const { service, db, queue } = setup();
    await assert.rejects(service.createElement({ name: '', kind: 'printer' }), ValidationError);
    assert.equal(queue.enqueueCalls, 0);
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('cierra la sesión tras una escritura correcta', async () => {
    const { service, db } = setup();
    await service.createElement({ name: 'A', kind: 'server' });
    assert.equal(db.calls.sessionsOpened, 1);
    assert.equal(db.calls.sessionsClosed, 1);
  });

  it('cierra la sesión, propaga el error y libera la cola si la escritura falla', async () => {
    const failure = Object.assign(new Error('fallo de Neo4j'), { code: 'Neo.TransientError.Test' });
    const { service, db, queue } = setup({ failWith: failure });
    await assert.rejects(service.createElement({ name: 'A', kind: 'server' }), (err) => err === failure);
    assert.equal(db.calls.sessionsClosed, 1);
    assert.equal(queue.getStats().active, 0);
    assert.equal(queue.getStats().failed, 1);
  });

  describe('reintento de executeWrite tras un resultado ambiguo', () => {
    // El doble ejecuta la función transaccional dos veces, como el driver al
    // reintentar. La respuesta del segundo intento la fija la prueba: representa
    // el nodo que el MERGE encontraría. Que Neo4j realmente lo encuentre y no lo
    // modifique depende del texto de la consulta (ver pruebas del repositorio)
    // y debe confirmarse contra una base real.
    function setupReplay() {
      const attempts = [];
      const existingNode = { labels: ['Element'], properties: null };
      const onRun = (query, params) => {
        attempts.push({ query, params: structuredClone(params) });
        if (attempts.length === 1) {
          existingNode.properties = {
            id: params.id, name: params.name, kind: params.kind, status: 'active',
            createdAt: FIXED_NOW, updatedAt: FIXED_NOW, ...params.optional,
          };
        }
        return [{ e: existingNode }];
      };
      const db = createFakeDb({ onRun, replayWrite: true });
      const queue = spyQueue();
      const service = createElementService({ openSession: db.openSession, writeQueue: queue });
      return { service, db, queue, attempts };
    }

    it('los dos intentos usan el mismo id y los mismos parámetros', async () => {
      const { service, attempts } = setupReplay();
      await service.createElement({ name: 'A', kind: 'server', location: 'Rack 1' });
      assert.equal(attempts.length, 2);
      assert.equal(attempts[0].query, ELEMENT_QUERIES.CREATE_ELEMENT);
      assert.equal(attempts[1].query, ELEMENT_QUERIES.CREATE_ELEMENT);
      assert.deepEqual(attempts[1].params, attempts[0].params);
      assert.match(attempts[0].params.id, UUID_V4_LOWER);
    });

    it('devuelve el elemento del segundo intento con el id generado', async () => {
      const { service, attempts } = setupReplay();
      const element = await service.createElement({ name: 'A', kind: 'server' });
      assert.equal(element.id, attempts[0].params.id);
      assert.equal(element.name, 'A');
    });

    it('ocupa la cola una sola vez y cierra una sola sesión', async () => {
      const { service, db, queue } = setupReplay();
      await service.createElement({ name: 'A', kind: 'server' });
      assert.equal(queue.enqueueCalls, 1);
      assert.equal(db.calls.executeWrite.length, 1);
      assert.equal(db.calls.sessionsOpened, 1);
      assert.equal(db.calls.sessionsClosed, 1);
    });

    it('cada llamada a createElement genera un id nuevo (el id no se reutiliza entre peticiones)', async () => {
      const { service, attempts } = setupReplay();
      await service.createElement({ name: 'A', kind: 'server' });
      await service.createElement({ name: 'B', kind: 'server' });
      assert.equal(attempts.length, 4);
      assert.equal(attempts[0].params.id, attempts[1].params.id);
      assert.equal(attempts[2].params.id, attempts[3].params.id);
      assert.notEqual(attempts[0].params.id, attempts[2].params.id);
    });
  });

  describe('fallo al cerrar la sesión', () => {
    it('no oculta una escritura ya confirmada: devuelve el elemento y registra el fallo', (t) => {
      const logged = t.mock.method(console, 'error', () => {});
      const store = createElementStore();
      const closeError = Object.assign(new Error('socket closed by host.databases.neo4j.io'), { code: 'ServiceUnavailable' });
      const db = createFakeDb({ onRun: store.onRun, closeFailsWith: closeError });
      const service = createElementService({ openSession: db.openSession, writeQueue: new WriteQueue() });

      return service.createElement({ name: 'A', kind: 'server' }).then((element) => {
        assert.equal(element.name, 'A');
        assert.equal(logged.mock.callCount(), 1);
        const line = logged.mock.calls[0].arguments.join(' ');
        assert.match(line, /^\[elements\] .*\(ServiceUnavailable\)\.$/);
        assert.ok(!line.includes('databases.neo4j.io'));
      });
    });

    it('no sustituye el error original de la escritura', async (t) => {
      t.mock.method(console, 'error', () => {});
      const original = new Error('fallo de la transacción');
      const db = createFakeDb({ failWith: original, closeFailsWith: new Error('fallo al cerrar') });
      const queue = new WriteQueue();
      const service = createElementService({ openSession: db.openSession, writeQueue: queue });

      await assert.rejects(service.createElement({ name: 'A', kind: 'server' }), (err) => err === original);
      assert.equal(queue.getStats().active, 0);
    });
  });
});

describe('elementService.getElementById', () => {
  it('devuelve un elemento existente', async () => {
    const { service } = setup({ initial: [EXISTING] });
    assert.deepEqual(await service.getElementById(EXISTING.id), {
      id: EXISTING.id,
      name: 'SRV-DB-01',
      kind: 'database',
      status: 'active',
      location: 'Sala 2',
      createdAt: '2026-12-05T10:30:00.123000000Z',
      updatedAt: '2026-12-05T10:30:00.123000000Z',
    });
  });

  it('busca con el id normalizado a minúsculas y como parámetro', async () => {
    const { service, db } = setup({ initial: [EXISTING] });
    await service.getElementById(EXISTING.id.toUpperCase());
    const { query, params } = db.calls.runs[0];
    assert.deepEqual(params, { id: EXISTING.id });
    assert.ok(!query.includes(EXISTING.id));
  });

  it('lanza NotFoundError (404) si no existe', async () => {
    const { service } = setup();
    await assert.rejects(service.getElementById(EXISTING.id), (err) => {
      assert.ok(err instanceof NotFoundError);
      assert.equal(err.status, 404);
      return true;
    });
  });

  it('rechaza un UUID inválido sin abrir sesión', async () => {
    const { service, db } = setup();
    await assert.rejects(service.getElementById('no-es-uuid'), ValidationError);
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('es una lectura: usa executeRead y no pasa por la cola', async () => {
    const { service, db, queue } = setup({ initial: [EXISTING] });
    await service.getElementById(EXISTING.id);
    assert.equal(db.calls.executeRead.length, 1);
    assert.equal(db.calls.executeWrite.length, 0);
    assert.equal(queue.enqueueCalls, 0);
  });

  it('cierra la sesión tanto si existe, como si no existe, como si falla', async () => {
    const found = setup({ initial: [EXISTING] });
    await found.service.getElementById(EXISTING.id);
    assert.equal(found.db.calls.sessionsClosed, 1);

    const missing = setup();
    await assert.rejects(missing.service.getElementById(EXISTING.id), NotFoundError);
    assert.equal(missing.db.calls.sessionsClosed, 1);

    const failing = setup({ failWith: new Error('fallo') });
    await assert.rejects(failing.service.getElementById(EXISTING.id), /fallo/);
    assert.equal(failing.db.calls.sessionsClosed, 1);
  });
});

describe('createElementService', () => {
  it('exige sus dependencias', () => {
    assert.throws(() => createElementService({}), TypeError);
  });
});

describe('elementService.listElements', () => {
  const listQueries = new Set(Object.values(ELEMENT_QUERIES.LIST_ELEMENTS));
  const node = (id) => fakeNode({
    id, name: id, kind: 'server', status: 'active', createdAt: FIXED_NOW, updatedAt: FIXED_NOW,
  });

  /**
   * Respuestas enlatadas por consulta exacta: COUNT -> total, LIST -> nodes.
   * El doble no filtra ni ordena; las pruebas verifican lo que el servicio envía.
   */
  function setupList({ total = 0, nodes = [], failWith } = {}) {
    const db = createFakeDb({
      failWith,
      onRun: (query) => {
        if (query === ELEMENT_QUERIES.COUNT_ELEMENTS) return [{ total }];
        if (listQueries.has(query)) return nodes.map((id) => ({ e: node(id) }));
        throw new Error('Doble de prueba: consulta no esperada.');
      },
    });
    const queue = spyQueue();
    const service = createElementService({ openSession: db.openSession, writeQueue: queue });
    return { service, db, queue };
  }

  it('ejecuta COUNT y luego LIST dentro de una sola executeRead y una sola sesión', async () => {
    const { service, db } = setupList({ total: 2, nodes: ['a', 'b'] });
    await service.listElements({});
    assert.equal(db.calls.sessionsOpened, 1);
    assert.equal(db.calls.sessionsClosed, 1);
    assert.equal(db.calls.executeRead.length, 1);
    assert.equal(db.calls.executeWrite.length, 0);
    assert.equal(db.calls.runs.length, 2);
    assert.equal(db.calls.runs[0].query, ELEMENT_QUERIES.COUNT_ELEMENTS);
    assert.equal(db.calls.runs[1].query, ELEMENT_QUERIES.LIST_ELEMENTS['createdAt:desc']);
  });

  it('no utiliza la cola de escritura', async () => {
    const { service, queue } = setupList({ total: 1, nodes: ['a'] });
    await service.listElements({});
    assert.equal(queue.enqueueCalls, 0);
  });

  it('devuelve los elementos serializados y la paginación', async () => {
    const { service } = setupList({ total: 2, nodes: ['a', 'b'] });
    const { items, pagination } = await service.listElements({});
    assert.deepEqual(items.map((e) => e.id), ['a', 'b']);
    assert.equal(typeof items[0].createdAt, 'string');
    assert.deepEqual(pagination, {
      page: 1, limit: 20, total: 2, totalPages: 1, hasNextPage: false, hasPreviousPage: false,
    });
  });

  it('envía filtros combinados, skip y limit con los tipos correctos', async () => {
    const { service, db } = setupList({ total: 50, nodes: ['x'] });
    await service.listElements({
      kind: 'database', status: 'active', search: '  db  ', sortBy: 'kind', page: '3', limit: '10',
    });
    const [count, list] = db.calls.runs;
    assert.deepEqual(count.params, { kind: 'database', status: 'active', search: 'db' });
    assert.equal(list.query, ELEMENT_QUERIES.LIST_ELEMENTS['kind:asc']);
    assert.equal(list.params.kind, 'database');
    assert.equal(list.params.status, 'active');
    assert.equal(list.params.search, 'db');
    assert.equal(list.params.skip.toNumber(), 20);
    assert.equal(list.params.limit.toNumber(), 10);
  });

  it('sin filtros envía null para kind, status y search', async () => {
    const { service, db } = setupList({ total: 0 });
    await service.listElements({});
    assert.deepEqual(db.calls.runs[0].params, { kind: null, status: null, search: null });
  });

  it('no consulta la página si empieza después del último elemento', async () => {
    const { service, db } = setupList({ total: 5 });
    const { items, pagination } = await service.listElements({ page: '2', limit: '5' });
    assert.deepEqual(items, []);
    assert.equal(pagination.total, 5);
    assert.equal(db.calls.runs.length, 1);
  });

  it('con total 0 no ejecuta LIST', async () => {
    const { service, db } = setupList({ total: 0 });
    const { items } = await service.listElements({});
    assert.deepEqual(items, []);
    assert.equal(db.calls.runs.length, 1);
  });

  it('parámetros inválidos no abren sesión', async () => {
    const { service, db } = setupList();
    await assert.rejects(service.listElements({ limit: '500' }), ValidationError);
    assert.equal(db.calls.sessionsOpened, 0);
  });

  it('un fallo de Neo4j se propaga y la sesión se cierra', async () => {
    const failure = new Error('fallo de lectura');
    const { service, db } = setupList({ failWith: failure });
    await assert.rejects(service.listElements({}), (err) => err === failure);
    assert.equal(db.calls.sessionsClosed, 1);
  });
});

describe('buildPagination', () => {
  for (const [caso, input, expected] of [
    ['total 0', { page: 1, limit: 20, total: 0 }, { totalPages: 0, hasNextPage: false, hasPreviousPage: false }],
    ['una página exacta', { page: 1, limit: 10, total: 10 }, { totalPages: 1, hasNextPage: false, hasPreviousPage: false }],
    ['resto en la última página', { page: 1, limit: 10, total: 21 }, { totalPages: 3, hasNextPage: true, hasPreviousPage: false }],
    ['página intermedia', { page: 2, limit: 10, total: 21 }, { totalPages: 3, hasNextPage: true, hasPreviousPage: true }],
    ['última página', { page: 3, limit: 10, total: 21 }, { totalPages: 3, hasNextPage: false, hasPreviousPage: true }],
    ['fuera de rango', { page: 9, limit: 10, total: 21 }, { totalPages: 3, hasNextPage: false, hasPreviousPage: true }],
    ['fuera de rango con total 0', { page: 2, limit: 20, total: 0 }, { totalPages: 0, hasNextPage: false, hasPreviousPage: true }],
  ]) {
    it(caso, () => {
      assert.deepEqual(buildPagination(input), { ...input, ...expected });
    });
  }
});
