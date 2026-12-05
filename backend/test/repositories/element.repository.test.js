import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  createElement,
  ELEMENT_QUERIES,
  findElementById,
  toElement,
} from '../../src/repositories/element.repository.js';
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
