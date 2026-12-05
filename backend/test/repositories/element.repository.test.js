import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import neo4j from 'neo4j-driver';

import {
  countElements,
  createElement,
  ELEMENT_QUERIES,
  findElementById,
  listElements,
  toElement,
} from '../../src/repositories/element.repository.js';
import { ELEMENT_SORT_FIELDS, SORT_ORDERS } from '../../src/validation/element.validation.js';
import { createFakeDb, FIXED_NOW, fakeNode } from '../helpers/fake-neo4j.js';

/**
 * Estas pruebas inspeccionan el TEXTO de las consultas y el uso de los
 * resultados. No ejecutan Cypher: que Neo4j acepte la consulta y almacene lo
 * esperado debe verificarse contra una base real.
 */

/** Consulta normalizada a una sola línea con espacios simples. */
const compact = (query) => query.replace(/\s+/g, ' ').trim();

describe('ELEMENT_QUERIES.CREATE_ELEMENT (texto Cypher)', () => {
  const query = compact(ELEMENT_QUERIES.CREATE_ELEMENT);

  it('genera la fecha una sola vez con datetime() en el servidor', () => {
    assert.match(query, /^WITH datetime\(\) AS now /);
    assert.equal(query.match(/datetime\(/g).length, 1);
  });

  it('hace MERGE solo por el id parametrizado', () => {
    assert.match(query, /MERGE \(e:Element \{id: \$id\}\)/);
    assert.equal(query.match(/\bMERGE\b/g).length, 1);
  });

  it('no usa CREATE (salvo la cláusula ON CREATE del MERGE)', () => {
    assert.doesNotMatch(query, /(?<!ON )\bCREATE\b/);
  });

  it('asigna en ON CREATE SET todas las propiedades iniciales', () => {
    const onCreate = query.match(/ON CREATE SET (.*) RETURN e$/)?.[1];
    assert.ok(onCreate, 'debe existir ON CREATE SET seguido de RETURN e');
    const assignments = onCreate.split(',').map((s) => s.trim());
    assert.deepEqual(assignments, [
      'e.name = $name',
      'e.kind = $kind',
      "e.status = 'active'",
      'e.createdAt = now',
      'e.updatedAt = now',
      'e += $optional',
    ]);
  });

  it('no modifica un nodo existente: sin ON MATCH ni SET fuera de ON CREATE', () => {
    assert.doesNotMatch(query, /ON MATCH/);
    assert.equal(query.match(/\bSET\b/g).length, 1, 'el único SET es el de ON CREATE SET');
    assert.doesNotMatch(query, /\bREMOVE\b|\bDELETE\b/);
  });

  it('devuelve el nodo con el alias e', () => {
    assert.match(query, /RETURN e$/);
  });
});

describe('ELEMENT_QUERIES.FIND_ELEMENT_BY_ID (texto Cypher)', () => {
  it('busca por id parametrizado y es de solo lectura', () => {
    const query = compact(ELEMENT_QUERIES.FIND_ELEMENT_BY_ID);
    assert.equal(query, 'MATCH (e:Element {id: $id}) RETURN e');
  });
});

describe('acceso a los resultados', () => {
  it('createElement lee la columna e', async () => {
    const node = fakeNode({ id: 'x', name: 'A', kind: 'server', status: 'active', createdAt: FIXED_NOW, updatedAt: FIXED_NOW });
    const db = createFakeDb({ onRun: () => [{ e: node }] });
    const session = db.openSession();
    const element = await session.executeWrite((tx) =>
      createElement(tx, { id: 'x', name: 'A', kind: 'server', optional: {} }));
    assert.equal(element.id, 'x');
  });

  it('el doble de prueba rechaza columnas inexistentes, como el driver', async () => {
    const db = createFakeDb({ onRun: () => [{ otra: fakeNode({}) }] });
    const session = db.openSession();
    await assert.rejects(
      session.executeWrite((tx) => createElement(tx, { id: 'x', name: 'A', kind: 'server', optional: {} })),
      /no field with key 'e'/,
    );
    await assert.rejects(session.executeRead((tx) => findElementById(tx, 'x')), /no field with key 'e'/);
  });

  it('findElementById devuelve null sin filas', async () => {
    const db = createFakeDb({ onRun: () => [] });
    const session = db.openSession();
    assert.equal(await session.executeRead((tx) => findElementById(tx, 'x')), null);
  });
});

describe('toElement', () => {
  it('convierte DateTime del driver a cadena ISO 8601', () => {
    const element = toElement(fakeNode({
      id: 'x', name: 'A', kind: 'server', status: 'active', createdAt: FIXED_NOW, updatedAt: FIXED_NOW,
    }));
    assert.equal(element.createdAt, '2026-12-05T10:30:00.123000000Z');
    assert.equal(element.updatedAt, '2026-12-05T10:30:00.123000000Z');
  });

  it('solo expone propiedades del modelo y omite opcionales ausentes', () => {
    const element = toElement(fakeNode({
      id: 'x', name: 'A', kind: 'server', status: 'active', createdAt: FIXED_NOW, updatedAt: FIXED_NOW,
      interna: 'no debe salir',
    }));
    assert.deepEqual(Object.keys(element), ['id', 'name', 'kind', 'status', 'createdAt', 'updatedAt']);
  });
});

describe('consultas del listado (texto Cypher)', () => {
  const FILTER = [
    'MATCH (e:Element)',
    'WHERE ($kind IS NULL OR e.kind = $kind)',
    'AND ($status IS NULL OR e.status = $status)',
    'AND ($search IS NULL OR toLower(e.name) CONTAINS toLower($search))',
  ].join(' ');
  const lists = ELEMENT_QUERIES.LIST_ELEMENTS;

  it('COUNT usa el filtro común y devuelve total', () => {
    assert.equal(compact(ELEMENT_QUERIES.COUNT_ELEMENTS), `${FILTER} RETURN count(e) AS total`);
  });

  it('hay exactamente diez variantes: cinco campos por dos sentidos, las mismas que admite la validación', () => {
    const expected = ELEMENT_SORT_FIELDS.flatMap((f) => SORT_ORDERS.map((o) => `${f}:${o}`)).sort();
    assert.deepEqual(Object.keys(lists).sort(), expected);
    assert.equal(expected.length, 10);
    assert.ok(Object.isFrozen(lists));
  });

  it('cada variante tiene el texto completo esperado (estática, sin valores de usuario)', () => {
    const order = {
      'name:asc': 'toLower(e.name) ASC, e.name ASC, e.id ASC',
      'name:desc': 'toLower(e.name) DESC, e.name DESC, e.id ASC',
      'kind:asc': 'e.kind ASC, e.id ASC',
      'kind:desc': 'e.kind DESC, e.id ASC',
      'status:asc': 'e.status ASC, e.id ASC',
      'status:desc': 'e.status DESC, e.id ASC',
      'createdAt:asc': 'e.createdAt ASC, e.id ASC',
      'createdAt:desc': 'e.createdAt DESC, e.id ASC',
      'updatedAt:asc': 'e.updatedAt ASC, e.id ASC',
      'updatedAt:desc': 'e.updatedAt DESC, e.id ASC',
    };
    for (const [key, orderBy] of Object.entries(order)) {
      assert.equal(compact(lists[key]), `${FILTER} RETURN e ORDER BY ${orderBy} SKIP $skip LIMIT $limit`, key);
    }
  });

  it('el desempate final por id es siempre ascendente', () => {
    for (const query of Object.values(lists)) {
      assert.match(compact(query), /, e\.id ASC SKIP \$skip LIMIT \$limit$/);
    }
  });

  it('la búsqueda es literal (CONTAINS), nunca una expresión regular', () => {
    for (const query of [ELEMENT_QUERIES.COUNT_ELEMENTS, ...Object.values(lists)]) {
      assert.match(query, /CONTAINS toLower\(\$search\)/);
      assert.doesNotMatch(query, /=~/);
    }
  });

  it('son de solo lectura', () => {
    for (const query of [ELEMENT_QUERIES.COUNT_ELEMENTS, ...Object.values(lists)]) {
      assert.doesNotMatch(query, /\b(CREATE|MERGE|SET|DELETE|REMOVE|DETACH|CALL)\b/);
    }
  });
});

describe('countElements y listElements', () => {
  function recordingDb(rows) {
    return createFakeDb({ onRun: () => rows });
  }

  it('countElements envía filtros ausentes como null y devuelve un number', async () => {
    const db = recordingDb([{ total: 7 }]);
    const total = await db.openSession().executeRead((tx) => countElements(tx, {}));
    assert.equal(total, 7);
    assert.deepEqual(db.calls.runs[0].params, { kind: null, status: null, search: null });
    assert.equal(db.calls.runs[0].query, ELEMENT_QUERIES.COUNT_ELEMENTS);
  });

  it('countElements convierte un Integer de Neo4j (driver sin disableLosslessIntegers)', async () => {
    const db = recordingDb([{ total: neo4j.int(42) }]);
    assert.equal(await db.openSession().executeRead((tx) => countElements(tx, {})), 42);
  });

  it('listElements envía skip y limit como enteros de Neo4j, no como number', async () => {
    const db = recordingDb([]);
    await db.openSession().executeRead((tx) => listElements(tx, {
      kind: 'server', status: null, search: 'web', sortBy: 'name', sortOrder: 'asc', skip: 40, limit: 20,
    }));
    const { query, params } = db.calls.runs[0];
    assert.equal(query, ELEMENT_QUERIES.LIST_ELEMENTS['name:asc']);
    assert.ok(neo4j.isInt(params.skip), 'skip debe ser Integer de Neo4j');
    assert.ok(neo4j.isInt(params.limit), 'limit debe ser Integer de Neo4j');
    assert.equal(params.skip.toNumber(), 40);
    assert.equal(params.limit.toNumber(), 20);
    assert.deepEqual({ ...params, skip: undefined, limit: undefined }, {
      kind: 'server', status: null, search: 'web', skip: undefined, limit: undefined,
    });
  });

  it('listElements elige la consulta estática de cada combinación de orden', async () => {
    for (const sortBy of ELEMENT_SORT_FIELDS) {
      for (const sortOrder of SORT_ORDERS) {
        const db = recordingDb([]);
        await db.openSession().executeRead((tx) => listElements(tx, { sortBy, sortOrder, skip: 0, limit: 1 }));
        assert.equal(db.calls.runs[0].query, ELEMENT_QUERIES.LIST_ELEMENTS[`${sortBy}:${sortOrder}`]);
      }
    }
  });

  it('listElements rechaza un orden no soportado sin consultar', async () => {
    const db = recordingDb([]);
    await assert.rejects(
      db.openSession().executeRead((tx) => listElements(tx, { sortBy: 'id', sortOrder: 'asc', skip: 0, limit: 1 })),
      /Criterio de ordenación no soportado/,
    );
    assert.equal(db.calls.runs.length, 0);
  });

  it('listElements serializa cada nodo con toElement, en el orden recibido', async () => {
    const base = { kind: 'server', status: 'active', createdAt: FIXED_NOW, updatedAt: FIXED_NOW };
    const db = recordingDb([
      { e: fakeNode({ ...base, id: 'b', name: 'B', location: 'Rack' }) },
      { e: fakeNode({ ...base, id: 'a', name: 'A', interna: 'x' }) },
    ]);
    const items = await db.openSession().executeRead((tx) =>
      listElements(tx, { sortBy: 'createdAt', sortOrder: 'desc', skip: 0, limit: 20 }));
    assert.deepEqual(items.map((e) => e.id), ['b', 'a']);
    assert.equal(items[0].location, 'Rack');
    assert.ok(!('location' in items[1]));
    assert.ok(!('interna' in items[1]));
    assert.equal(items[1].createdAt, '2026-12-05T10:30:00.123000000Z');
  });
});
