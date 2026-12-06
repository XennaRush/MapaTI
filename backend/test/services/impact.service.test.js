import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import neo4j from 'neo4j-driver';

import { NotFoundError, ValidationError } from '../../src/errors/http-errors.js';
import { IMPACT_QUERIES as Q, ImpactResultError } from '../../src/repositories/impact.repository.js';
import {
  buildImpactData,
  createImpactService,
  IMPACT_MESSAGES as M,
  IMPACT_WARNINGS as W,
} from '../../src/services/impact.service.js';
import { createFakeDb, scriptedQueries } from '../helpers/fake-neo4j.js';
import { chain, createImpactGraph, element } from '../helpers/fake-impact-graph.js';

/**
 * Pruebas del servicio con Neo4j simulado. El grafo en memoria
 * (helpers/fake-impact-graph.js) responde con la semántica que el modelo
 * ESPERA de cada consulta: estas pruebas verifican las decisiones del
 * servicio, el contrato, el uso de sesiones y transacciones, y fijan el
 * resultado esperado de los casos que se validarán en AuraDB. No demuestran
 * que Neo4j ejecute el algoritmo así.
 */

const F = 'f0000000-0000-4000-8000-000000000000';
const NAS = F;
const BD = 'b0000000-0000-4000-8000-000000000001';
const PORTAL = 'a0000000-0000-4000-8000-000000000002';
const API = 'c0000000-0000-4000-8000-000000000003';
const X = 'd0000000-0000-4000-8000-000000000004';
const Y = 'e0000000-0000-4000-8000-000000000005';
const MISSING = '99999999-9999-4999-8999-999999999999';

/** Servicio sobre un grafo de referencia. */
function setup(graph, dbOptions = {}) {
  const g = createImpactGraph(graph);
  const db = createFakeDb({ onRun: g.onRun, ...dbOptions });
  const service = createImpactService({ openSession: db.openSession });
  return { g, db, service };
}

/** Resumen [nombre, depth, impactType] de los afectados. */
const summary = ({ data }) => data.affected.map((a) => [a.name, a.depth, a.impactType]);

describe('createImpactService', () => {
  it('exige openSession', () => {
    assert.throws(() => createImpactService({}), TypeError);
    assert.throws(() => createImpactService({ openSession: 'x' }), TypeError);
  });

  it('solo expone analyzeImpact y no necesita la cola de escritura', () => {
    const service = createImpactService({ openSession: () => {} });
    assert.deepEqual(Object.keys(service), ['analyzeImpact']);
    assert.ok(Object.isFrozen(service));
  });
});

describe('analyzeImpact: validación antes de abrir sesión', () => {
  for (const [label, args] of [
    ['UUID inválido', ['no-es-uuid']],
    ['identificador ausente', [undefined]],
    ['parámetros de consulta', [F, { depth: '20' }]],
    ['cuerpo con datos', [F, {}, { depth: 20 }]],
  ]) {
    it(`${label}: 400 sin abrir sesión`, async () => {
      const { db, service } = setup({ elements: [element(F, 'F')] });
      await assert.rejects(service.analyzeImpact(...args), ValidationError);
      assert.equal(db.calls.sessionsOpened, 0);
    });
  }

  it('normaliza el id a minúsculas antes de consultar', async () => {
    const { g, service } = setup({ elements: [element(F, 'F')] });
    const result = await service.analyzeImpact(F.toUpperCase());
    assert.equal(result.data.elementId, F);
    assert.ok(g.runs.every((r) => r.params.elementId === F));
  });
});

describe('analyzeImpact: casos de 7.6', () => {
  it('1. elemento inexistente: 404 con el mensaje común, sin consultar afectados', async () => {
    const { g, db, service } = setup({ elements: [element(F, 'F')] });
    await assert.rejects(service.analyzeImpact(MISSING), (error) => {
      assert.ok(error instanceof NotFoundError);
      assert.equal(error.message, 'Elemento no encontrado.');
      assert.equal(error.message, M.ELEMENT_NOT_FOUND);
      return true;
    });
    assert.deepEqual(g.runs.map((r) => r.query), [Q.GET_ELEMENT_STATUS]);
    assert.equal(db.calls.sessionsClosed, 1);
  });

  it('2. elemento inactivo: analyzed false, truncated null y advertencia ELEMENT_INACTIVE', async () => {
    const { g, service } = setup({
      elements: [element(F, 'F', { status: 'inactive' }), element(BD, 'BD')],
      dependsOn: [[BD, F]],
    });
    const result = await service.analyzeImpact(F);
    assert.deepEqual(result, {
      data: { elementId: F, analyzed: false, affected: [], depthLimit: 10, truncated: null },
      warnings: [{
        code: 'ELEMENT_INACTIVE',
        message: 'No se ejecutó el análisis porque el elemento está inactivo y no forma parte de la infraestructura vigente.',
      }],
    });
    // No se ejecutan la consulta principal ni la de truncamiento.
    assert.deepEqual(g.runs.map((r) => r.query), [Q.GET_ELEMENT_STATUS]);
  });

  it('3. elemento activo sin dependientes: resultado válido vacío, truncated false, sin advertencias', async () => {
    const { service } = setup({ elements: [element(F, 'F')] });
    assert.deepEqual(await service.analyzeImpact(F), {
      data: { elementId: F, analyzed: true, affected: [], depthLimit: 10, truncated: false },
      warnings: [],
    });
  });

  it('estado fuera del modelo: error interno, no un análisis', async () => {
    for (const status of [null, 'retired', 'ACTIVE']) {
      const { service, db } = setup({ elements: [element(F, 'F', { status })] });
      await assert.rejects(service.analyzeImpact(F), ImpactResultError, String(status));
      assert.equal(db.calls.sessionsClosed, 1);
    }
  });
});

describe('analyzeImpact: algoritmo (semántica de referencia, casos para AuraDB)', () => {
  it('caso 1: impacto directo', async () => {
    const { service } = setup({ elements: [element(F, 'NAS-01'), element(BD, 'BD Clientes', { kind: 'database' })], dependsOn: [[BD, F]] });
    const result = await service.analyzeImpact(F);
    assert.deepEqual(result.data.affected, [{ id: BD, name: 'BD Clientes', kind: 'database', depth: 1, impactType: 'direct' }]);
    assert.equal(result.data.truncated, false);
  });

  it('caso 2: impacto indirecto (Portal Web -> BD Clientes -> NAS-01, y una API encima)', async () => {
    const { service } = setup({
      elements: [element(NAS, 'NAS-01', { kind: 'storage' }), element(BD, 'BD Clientes', { kind: 'database' }),
        element(PORTAL, 'Portal Web', { kind: 'application' }), element(API, 'API Pedidos', { kind: 'application' })],
      dependsOn: [[PORTAL, BD], [BD, NAS], [API, PORTAL]],
    });
    const result = await service.analyzeImpact(NAS);
    assert.deepEqual(summary(result), [['BD Clientes', 1, 'direct'], ['Portal Web', 2, 'indirect'], ['API Pedidos', 3, 'indirect']]);
    assert.deepEqual(result.data.affected[1], { id: PORTAL, name: 'Portal Web', kind: 'application', depth: 2, impactType: 'indirect' });
  });

  it('caso 3: varias rutas: aparece una vez con la distancia mínima', async () => {
    // X -> A -> B -> F (3) y X -> F (1); Y -> A -> B -> F (3) y Y -> B -> F (2)
    const { service } = setup({
      elements: [element(F, 'F'), element(BD, 'B'), element(API, 'A'), element(X, 'X'), element(Y, 'Y')],
      dependsOn: [[BD, F], [API, BD], [X, API], [X, F], [Y, API], [Y, BD]],
    });
    const result = await service.analyzeImpact(F);
    assert.deepEqual(summary(result), [['B', 1, 'direct'], ['X', 1, 'direct'], ['A', 2, 'indirect'], ['Y', 2, 'indirect']]);
    assert.equal(new Set(result.data.affected.map((a) => a.id)).size, 4);
  });

  it('caso 4: un elemento inactivo corta la ruta y no aparece', async () => {
    // A -> X(inactivo) -> F
    const { service } = setup({
      elements: [element(F, 'F'), element(X, 'X', { status: 'inactive' }), element(API, 'A')],
      dependsOn: [[X, F], [API, X]],
    });
    assert.deepEqual((await service.analyzeImpact(F)).data.affected, []);
  });

  it('caso 5: una ruta alternativa activa permite que el dependiente aparezca, con su distancia', async () => {
    // A -> X(inactivo) -> F (2, cortada) y A -> Y -> B -> F (3, activa)
    const { service } = setup({
      elements: [element(F, 'F'), element(X, 'X', { status: 'inactive' }), element(API, 'A'), element(Y, 'Y'), element(BD, 'B')],
      dependsOn: [[X, F], [API, X], [API, Y], [Y, BD], [BD, F]],
    });
    assert.deepEqual(summary(await service.analyzeImpact(F)), [['B', 1, 'direct'], ['Y', 2, 'indirect'], ['A', 3, 'indirect']]);
  });

  it('caso 6: el elemento a 10 relaciones aparece y no hay truncamiento', async () => {
    const c = chain('aaaa', 10, F);
    const { service } = setup({ elements: [element(F, 'F'), ...c.elements], dependsOn: c.dependsOn });
    const result = await service.analyzeImpact(F);
    assert.equal(result.data.affected.length, 10);
    assert.deepEqual(result.data.affected.at(-1), { id: c.ids[9], name: 'aaaa-10', kind: 'server', depth: 10, impactType: 'indirect' });
    assert.equal(result.data.truncated, false);
    assert.deepEqual(result.warnings, []);
  });

  it('caso 7: un dependiente a 11 relaciones activa truncated y la advertencia', async () => {
    const c = chain('aaaa', 11, F);
    const { service } = setup({ elements: [element(F, 'F'), ...c.elements], dependsOn: c.dependsOn });
    const result = await service.analyzeImpact(F);
    assert.equal(result.data.analyzed, true);
    assert.equal(result.data.affected.length, 10);
    assert.ok(!result.data.affected.some((a) => a.id === c.ids[10]));
    assert.equal(result.data.truncated, true);
    assert.deepEqual(result.warnings, [{
      code: 'IMPACT_TRUNCATED',
      message: 'El análisis es parcial: existen dependientes activos a más de 10 niveles que no aparecen en el resultado.',
    }]);
  });

  it('caso 8: cadena de 15: truncado (el nodo a 11 tiene distancia mínima exactamente 11)', async () => {
    const c = chain('aaaa', 15, F);
    const { g, service } = setup({ elements: [element(F, 'F'), ...c.elements], dependsOn: c.dependsOn });
    const result = await service.analyzeImpact(F);
    assert.equal(result.data.affected.length, 10);
    assert.equal(result.data.truncated, true);
    // Equivalencia de 7.5: existe d > 10 <=> existe d = 11.
    const d = [...g.minimumDistances(F).values()];
    assert.ok(d.some((v) => v > 10) && d.some((v) => v === 11));
  });

  it('caso 8b: un dependiente a 12 cuyo nodo intermedio a 11 es activo: truncado', async () => {
    const c = chain('aaaa', 12, F);
    const { service } = setup({ elements: [element(F, 'F'), ...c.elements], dependsOn: c.dependsOn });
    assert.equal((await service.analyzeImpact(F)).data.truncated, true);
  });

  it('caso 9: falso positivo evitado: ruta de 11 y otra de 2 -> d = 2, no truncado', async () => {
    // X -> c10 -> ... -> c1 -> F (11 saltos) y X -> B -> F (2 saltos)
    const c = chain('aaaa', 10, F);
    const { service } = setup({
      elements: [element(F, 'F'), ...c.elements, element(X, 'X'), element(BD, 'B')],
      dependsOn: [...c.dependsOn, [X, c.ids[9]], [X, BD], [BD, F]],
    });
    const result = await service.analyzeImpact(F);
    const x = result.data.affected.find((a) => a.id === X);
    assert.deepEqual(x, { id: X, name: 'X', kind: 'server', depth: 2, impactType: 'indirect' });
    assert.equal(result.data.affected.filter((a) => a.id === X).length, 1);
    assert.equal(result.data.truncated, false);
    assert.deepEqual(result.warnings, []);
  });

  it('caso 9b: la ruta corta pasa por un inactivo: d(X) = 11 y sí hay truncamiento', async () => {
    const c = chain('aaaa', 10, F);
    const { service } = setup({
      elements: [element(F, 'F'), ...c.elements, element(X, 'X'), element(BD, 'B', { status: 'inactive' })],
      dependsOn: [...c.dependsOn, [X, c.ids[9]], [X, BD], [BD, F]],
    });
    const result = await service.analyzeImpact(F);
    assert.ok(!result.data.affected.some((a) => a.id === X));
    assert.equal(result.data.truncated, true);
  });

  it('caso 9c: el nodo a 11 saltos está inactivo: la cadena se corta, no hay truncamiento', async () => {
    const c = chain('aaaa', 13, F, { inactive: [11] });
    const { service } = setup({ elements: [element(F, 'F'), ...c.elements], dependsOn: c.dependsOn });
    const result = await service.analyzeImpact(F);
    assert.equal(result.data.affected.length, 10);
    assert.equal(result.data.truncated, false);
  });

  it('caso 10: el propio elemento inactivo no se analiza (también con dependientes)', async () => {
    const c = chain('aaaa', 12, F);
    const { service } = setup({ elements: [element(F, 'F', { status: 'inactive' }), ...c.elements], dependsOn: c.dependsOn });
    const result = await service.analyzeImpact(F);
    assert.equal(result.data.analyzed, false);
    assert.equal(result.data.truncated, null);
    assert.deepEqual(result.warnings.map((w) => w.code), ['ELEMENT_INACTIVE']);
  });

  it('caso 11: solo CONNECTED_TO: sin impactos', async () => {
    const { service } = setup({
      elements: [element(F, 'F'), element(X, 'X'), element(Y, 'Y')],
      connectedTo: [[X, F], [F, Y]],
    });
    assert.deepEqual((await service.analyzeImpact(F)).data.affected, []);
  });

  it('caso 12: los elementos requeridos por F no son afectados', async () => {
    // F -> BD -> NAS (F depende de ellos); solo PORTAL depende de F.
    const NAS2 = Y;
    const { service } = setup({
      elements: [element(F, 'F'), element(BD, 'BD'), element(NAS2, 'NAS'), element(PORTAL, 'Portal')],
      dependsOn: [[F, BD], [BD, NAS2], [PORTAL, F]],
    });
    assert.deepEqual(summary(await service.analyzeImpact(F)), [['Portal', 1, 'direct']]);
  });

  it('caso 13: el estado de otros incidentes no cambia el resultado', async () => {
    const graph = { elements: [element(F, 'F'), element(BD, 'BD')], dependsOn: [[BD, F]] };
    const without = await setup(graph).service.analyzeImpact(F);
    const withIncidents = await setup({
      ...graph,
      incidents: [{ id: 'i1', elementId: BD, status: 'open' }, { id: 'i2', elementId: F, status: 'closed' }],
    }).service.analyzeImpact(F);
    assert.deepEqual(withIncidents, without);
  });

  it('orden determinista: profundidad, nombre e id como desempate', async () => {
    const A1 = '10000000-0000-4000-8000-000000000001';
    const A2 = '20000000-0000-4000-8000-000000000002';
    const { service } = setup({
      elements: [element(F, 'F'), element(A2, 'Mismo'), element(A1, 'Mismo'), element(BD, 'Alfa'), element(X, 'Zeta')],
      dependsOn: [[A2, F], [A1, F], [X, F], [BD, X]],
    });
    const result = await service.analyzeImpact(F);
    assert.deepEqual(result.data.affected.map((a) => a.id), [A1, A2, X, BD]);
  });
});

describe('analyzeImpact: interpretación de resultados', () => {
  /** Servicio con respuestas fijas por consulta (no interpreta Cypher). */
  function scripted(handlers, dbOptions) {
    const db = createFakeDb({ onRun: scriptedQueries(handlers), ...dbOptions });
    return { db, service: createImpactService({ openSession: db.openSession }) };
  }
  const active = { [Q.GET_ELEMENT_STATUS]: () => [{ status: 'active' }] };

  it('la respuesta de truncamiento true añade la advertencia; false no', async () => {
    for (const truncated of [true, false]) {
      const { service } = scripted({ ...active, [Q.FIND_AFFECTED]: () => [], [Q.DETECT_TRUNCATION]: () => [{ truncated }] });
      const result = await service.analyzeImpact(F);
      assert.equal(result.data.truncated, truncated);
      assert.deepEqual(result.warnings, truncated ? [{ ...W.IMPACT_TRUNCATED }] : []);
    }
  });

  it('las advertencias son copias: el llamador no puede alterar las constantes', async () => {
    const { service } = scripted({ ...active, [Q.FIND_AFFECTED]: () => [], [Q.DETECT_TRUNCATION]: () => [{ truncated: true }] });
    const result = await service.analyzeImpact(F);
    result.warnings[0].message = 'x';
    assert.notEqual(W.IMPACT_TRUNCATED.message, 'x');
  });

  it('un id repetido en el resultado es un error interno', async () => {
    const row = { id: BD, name: 'BD', kind: 'database', depth: neo4j.int(1), impactType: 'direct' };
    const { service } = scripted({ ...active, [Q.FIND_AFFECTED]: () => [row, row], [Q.DETECT_TRUNCATION]: () => [{ truncated: false }] });
    await assert.rejects(service.analyzeImpact(F), ImpactResultError);
  });

  it('un truncamiento desconocido es un error, nunca un resultado completo', async () => {
    const { service } = scripted({ ...active, [Q.FIND_AFFECTED]: () => [], [Q.DETECT_TRUNCATION]: () => [{ truncated: null }] });
    await assert.rejects(service.analyzeImpact(F), ImpactResultError);
  });

  it('buildImpactData fija el orden de propiedades del contrato', () => {
    assert.deepEqual(Object.keys(buildImpactData(F, { analyzed: true, affected: [], truncated: false })),
      ['elementId', 'analyzed', 'affected', 'depthLimit', 'truncated']);
  });
});

describe('analyzeImpact: sesión, transacción y cola', () => {
  it('una sesión, una sola transacción executeRead, ninguna escritura; la sesión se cierra', async () => {
    const c = chain('aaaa', 11, F);
    const { g, db, service } = setup({ elements: [element(F, 'F'), ...c.elements], dependsOn: c.dependsOn });
    await service.analyzeImpact(F);
    assert.equal(db.calls.sessionsOpened, 1);
    assert.equal(db.calls.sessionsClosed, 1);
    assert.equal(db.calls.executeRead.length, 1);
    assert.equal(db.calls.executeWrite.length, 0);
    // Las tres consultas, en el orden del modelo (8), dentro de esa transacción.
    assert.deepEqual(g.runs.map((r) => r.query), [Q.GET_ELEMENT_STATUS, Q.FIND_AFFECTED, Q.DETECT_TRUNCATION]);
    assert.equal(db.calls.runs.length, 3);
  });

  it('error de consulta: se propaga y la sesión se cierra', async () => {
    const failure = Object.assign(new Error('bolt://host secreto'), { code: 'Neo.TransientError.General.DatabaseUnavailable' });
    const { db, service } = setup({ elements: [element(F, 'F')] }, { failWith: failure });
    await assert.rejects(service.analyzeImpact(F), (error) => error === failure);
    assert.equal(db.calls.sessionsOpened, 1);
    assert.equal(db.calls.sessionsClosed, 1);
  });

  it('error al cerrar la sesión: no sustituye al resultado', async (t) => {
    t.mock.method(console, 'error', () => {});
    const { db, service } = setup({ elements: [element(F, 'F')] }, { closeFailsWith: Object.assign(new Error('x'), { code: 'X' }) });
    const result = await service.analyzeImpact(F);
    assert.equal(result.data.analyzed, true);
    assert.equal(db.calls.sessionsClosed, 1);
  });

  it('no usa la cola global de escritura: una cola espía pasada al servicio nunca se invoca', async () => {
    const spyQueue = { enqueue: () => { throw new Error('la lectura no debe usar la cola'); } };
    const db = createFakeDb({ onRun: createImpactGraph({ elements: [element(F, 'F')] }).onRun });
    const service = createImpactService({ openSession: db.openSession, writeQueue: spyQueue });
    await service.analyzeImpact(F);
    assert.equal(db.calls.executeWrite.length, 0);
  });

  it('el servicio no importa la infraestructura de escritura ni contiene Cypher', () => {
    const source = readFileSync(new URL('../../src/services/impact.service.js', import.meta.url), 'utf8');
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    for (const forbidden of ['write-queue', 'run-write', 'runWrite', 'writeQueue', 'executeWrite', 'MATCH', 'DEPENDS_ON']) {
      assert.ok(!code.includes(forbidden), forbidden);
    }
  });
});
