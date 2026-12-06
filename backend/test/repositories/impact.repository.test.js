import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import neo4j from 'neo4j-driver';

import * as repository from '../../src/repositories/impact.repository.js';
import { IMPACT_DEPTH_LIMIT, IMPACT_QUERIES as Q, ImpactResultError } from '../../src/repositories/impact.repository.js';
import { fakeRecord } from '../helpers/fake-neo4j.js';

/**
 * Pruebas del texto Cypher y de la lectura de resultados. No ejecutan Cypher:
 * que Neo4j acepte estas consultas y calcule los afectados y el truncamiento
 * como dice el modelo se comprobará contra AuraDB (campaña posterior).
 */

const F = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
const A = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const B = '0b1c2d3e-4f5a-4b6c-8d7e-1f2a3b4c5d6e';

function fakeTx(rows = []) {
  const runs = [];
  return {
    runs,
    async run(query, params) {
      runs.push({ query, params });
      return { records: rows.map(fakeRecord) };
    },
  };
}

const normalize = (q) => q.replace(/\s+/g, ' ').trim();
const ALL = Object.entries(Q);

describe('consultas del análisis de impacto (texto Cypher)', () => {
  it('son exactamente tres, de texto fijo', () => {
    assert.deepEqual(Object.keys(Q), ['GET_ELEMENT_STATUS', 'FIND_AFFECTED', 'DETECT_TRUNCATION']);
    assert.ok(Object.isFrozen(Q));
    for (const [name, query] of ALL) {
      assert.equal(typeof query, 'string', name);
      assert.ok(!query.includes('${'), `${name}: interpolación`);
    }
  });

  it('el código fuente no interpola nada en las consultas', () => {
    const source = readFileSync(new URL('../../src/repositories/impact.repository.js', import.meta.url), 'utf8');
    assert.ok(!source.includes('${'), 'el repositorio no debe usar plantillas con interpolación');
  });

  it('su único parámetro es $elementId', () => {
    for (const [name, query] of ALL) {
      const params = new Set([...query.matchAll(/\$([A-Za-z]+)/g)].map((m) => m[1]));
      assert.deepEqual([...params], ['elementId'], name);
    }
  });

  it('localizan F por id como :Element', () => {
    for (const [name, query] of ALL) {
      assert.ok(/\(\w+:Element \{id: \$elementId\}\)/.test(query), name);
    }
  });

  it('son de solo lectura', () => {
    for (const [name, query] of ALL) {
      assert.ok(!/\b(CREATE|MERGE|DELETE|DETACH|SET|REMOVE|CALL|LOAD|FOREACH)\b/i.test(query), name);
    }
  });

  it('solo recorren DEPENDS_ON, nunca CONNECTED_TO, OCCURRED_ON ni ASSIGNED_TO', () => {
    for (const [name, query] of ALL) {
      assert.ok(!/CONNECTED_TO|OCCURRED_ON|ASSIGNED_TO|Incident|Technician/.test(query), name);
      for (const rel of query.matchAll(/-\[([^\]]*)\]-/g)) {
        assert.match(rel[1], /^\w*:DEPENDS_ON\*/, `${name}: ${rel[0]}`);
      }
    }
  });

  it('recorren DEPENDS_ON hacia F (dependiente -> requerido), nunca desde F', () => {
    for (const [name, query] of ALL) {
      assert.ok(!/<-/.test(query), `${name}: relación entrante`);
      assert.ok(!/\(failed[^)]*\)\s*-\[/.test(query), `${name}: ruta que sale de F`);
    }
  });

  it('el límite de profundidad es 10 y coincide con las consultas', () => {
    assert.equal(IMPACT_DEPTH_LIMIT, 10);
    assert.ok(Q.FIND_AFFECTED.includes('[:DEPENDS_ON*1..10]'));
    assert.ok(Q.DETECT_TRUNCATION.includes('[:DEPENDS_ON*11]'));
    assert.ok(Q.DETECT_TRUNCATION.includes('[:DEPENDS_ON*1..10]'));
    assert.ok(!/\*1\.\.(?!10\])/.test(Q.FIND_AFFECTED + Q.DETECT_TRUNCATION), 'sin rutas no acotadas');
  });

  it('GET_ELEMENT_STATUS es la comprobación previa del modelo (7.6)', () => {
    assert.equal(normalize(Q.GET_ELEMENT_STATUS), 'MATCH (e:Element {id: $elementId}) RETURN e.status AS status');
  });

  it('FIND_AFFECTED es la consulta principal del modelo (8.1) con id como desempate', () => {
    assert.equal(normalize(Q.FIND_AFFECTED), normalize(`
      MATCH path = (dependent:Element)-[:DEPENDS_ON*1..10]-> (failed:Element {id: $elementId})
      WHERE all(n IN nodes(path) WHERE n.status = 'active')
      WITH dependent, min(length(path)) AS depth
      RETURN dependent.id AS id, dependent.name AS name, dependent.kind AS kind, depth AS depth,
             CASE WHEN depth = 1 THEN 'direct' ELSE 'indirect' END AS impactType
      ORDER BY depth, name, id`));
  });

  it('DETECT_TRUNCATION es la consulta de 7.5: ruta activa de 11 saltos y ninguna activa de 1 a 10', () => {
    assert.equal(normalize(Q.DETECT_TRUNCATION), normalize(`
      MATCH (failed:Element {id: $elementId})
      RETURN EXISTS {
        MATCH path = (candidate:Element)-[:DEPENDS_ON*11]->(failed)
        WHERE all(n IN nodes(path) WHERE n.status = 'active')
          AND NOT EXISTS {
            MATCH shorter = (candidate)-[:DEPENDS_ON*1..10]->(failed)
            WHERE all(m IN nodes(shorter) WHERE m.status = 'active')
          }
      } AS truncated`));
  });

  it('DETECT_TRUNCATION no usa la variante con $withinLimitIds', () => {
    assert.ok(!Q.DETECT_TRUNCATION.includes('withinLimitIds'));
  });
});

describe('getElementStatus', () => {
  it('devuelve el estado y envía el id como parámetro', async () => {
    const tx = fakeTx([{ status: 'active' }]);
    assert.deepEqual(await repository.getElementStatus(tx, F), { status: 'active' });
    assert.deepEqual(tx.runs, [{ query: Q.GET_ELEMENT_STATUS, params: { elementId: F } }]);
  });

  it('devuelve null si el elemento no existe', async () => {
    assert.equal(await repository.getElementStatus(fakeTx([]), F), null);
  });

  it('devuelve el estado aunque no sea del modelo, para que decida el servicio', async () => {
    assert.deepEqual(await repository.getElementStatus(fakeTx([{ status: null }]), F), { status: null });
  });
});

describe('findAffected', () => {
  const row = (id, name, depth, impactType, kind = 'server') => ({ id, name, kind, depth, impactType });

  it('convierte los Integer de Neo4j y conserva el orden de la consulta', async () => {
    const tx = fakeTx([
      row(A, 'BD Clientes', neo4j.int(1), 'direct', 'database'),
      row(B, 'Portal Web', neo4j.int(2), 'indirect', 'application'),
    ]);
    const affected = await repository.findAffected(tx, F);
    assert.deepEqual(affected, [
      { id: A, name: 'BD Clientes', kind: 'database', depth: 1, impactType: 'direct' },
      { id: B, name: 'Portal Web', kind: 'application', depth: 2, impactType: 'indirect' },
    ]);
    assert.equal(typeof affected[0].depth, 'number');
    assert.deepEqual(tx.runs, [{ query: Q.FIND_AFFECTED, params: { elementId: F } }]);
  });

  it('acepta profundidades que ya son números y el límite 10', async () => {
    const affected = await repository.findAffected(fakeTx([row(A, 'x', 10, 'indirect')]), F);
    assert.equal(affected[0].depth, 10);
  });

  it('devuelve una lista vacía sin filas', async () => {
    assert.deepEqual(await repository.findAffected(fakeTx([]), F), []);
  });

  it('solo expone las propiedades del contrato', async () => {
    const [item] = await repository.findAffected(fakeTx([row(A, 'x', neo4j.int(1), 'direct')]), F);
    assert.deepEqual(Object.keys(item), ['id', 'name', 'kind', 'depth', 'impactType']);
  });

  for (const [label, depth] of [
    ['0', neo4j.int(0)],
    ['11', neo4j.int(11)],
    ['negativa', -1],
    ['decimal', 1.5],
    ['texto', '1'],
    ['null', null],
    ['Integer fuera del rango seguro', neo4j.int('9007199254740993')],
  ]) {
    it(`rechaza una profundidad ${label}`, async () => {
      await assert.rejects(repository.findAffected(fakeTx([row(A, 'x', depth, 'indirect')]), F), ImpactResultError);
    });
  }

  it('rechaza una clasificación incoherente con la profundidad', async () => {
    await assert.rejects(repository.findAffected(fakeTx([row(A, 'x', neo4j.int(1), 'indirect')]), F), ImpactResultError);
    await assert.rejects(repository.findAffected(fakeTx([row(A, 'x', neo4j.int(2), 'direct')]), F), ImpactResultError);
  });

  it('rechaza una fila sin id', async () => {
    await assert.rejects(repository.findAffected(fakeTx([row(null, 'x', neo4j.int(1), 'direct')]), F), ImpactResultError);
  });

  it('pedir una columna que la consulta no devuelve es un error', async () => {
    await assert.rejects(repository.findAffected(fakeTx([{ id: A, name: 'x', depth: 1, impactType: 'direct' }]), F));
  });
});

describe('detectTruncation', () => {
  it('devuelve true o false y envía el id como parámetro', async () => {
    const tx = fakeTx([{ truncated: true }]);
    assert.equal(await repository.detectTruncation(tx, F), true);
    assert.deepEqual(tx.runs, [{ query: Q.DETECT_TRUNCATION, params: { elementId: F } }]);
    assert.equal(await repository.detectTruncation(fakeTx([{ truncated: false }]), F), false);
  });

  it('sin filas es un error, no un resultado completo', async () => {
    await assert.rejects(repository.detectTruncation(fakeTx([]), F), ImpactResultError);
  });

  it('un valor no booleano es un error, no false', async () => {
    for (const truncated of [null, 0, 'false', undefined]) {
      await assert.rejects(repository.detectTruncation(fakeTx([{ truncated }]), F), ImpactResultError, String(truncated));
    }
  });
});
