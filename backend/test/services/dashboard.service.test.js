import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ValidationError } from '../../src/errors/http-errors.js';
import { DASHBOARD_QUERIES as Q } from '../../src/repositories/dashboard.repository.js';
import { buildSummary, createDashboardService } from '../../src/services/dashboard.service.js';
import { ELEMENT_KINDS } from '../../src/validation/element.validation.js';
import { INCIDENT_SEVERITIES, INCIDENT_STATUSES } from '../../src/validation/incident.validation.js';
import { at, createDashboardGraph, E, GRAPH, I, id, incident, T } from '../helpers/fake-dashboard-graph.js';
import { createFakeDb } from '../helpers/fake-neo4j.js';

/*
 * Panel operativo: agregación, límites, orden y ausencia de datos personales,
 * sobre un grafo en memoria con la semántica documentada de las consultas
 * (helpers/fake-dashboard-graph.js; no interpreta Cypher).
 */

const NOW = new Date('2026-12-07T10:00:00.000Z');
function setup(graph = GRAPH, dbOptions = {}) {
  const db = createFakeDb({ onRun: createDashboardGraph(graph).onRun, ...dbOptions });
  const service = createDashboardService({ openSession: db.openSession, now: () => NOW });
  return { db, service };
}

describe('dashboard.service: getSummary', () => {
  it('grafo vacío: todo a cero, catálogos completos y listados vacíos', async () => {
    const { service } = setup({});
    assert.deepEqual(await service.getSummary({}, undefined), {
      generatedAt: '2026-12-07T10:00:00.000Z',
      elements: { total: 0, active: 0, inactive: 0, byKind: ELEMENT_KINDS.map((kind) => ({ kind, total: 0 })) },
      incidents: {
        total: 0,
        active: 0,
        unassignedActive: 0,
        byStatus: { open: 0, in_progress: 0, resolved: 0, closed: 0 },
        bySeverity: { low: 0, medium: 0, high: 0, critical: 0 },
        recent: [],
      },
      technicians: { total: 0, active: 0, inactive: 0, withActiveIncidents: 0, workload: [] },
    });
  });

  it('elementos: total, activos, inactivos y distribución por tipo en el orden del catálogo', async () => {
    const { elements } = await setup().service.getSummary({}, undefined);
    assert.deepEqual({ ...elements, byKind: undefined }, { total: 4, active: 3, inactive: 1, byKind: undefined });
    assert.deepEqual(elements.byKind.map((k) => k.kind), ELEMENT_KINDS);
    assert.deepEqual(elements.byKind.filter((k) => k.total > 0), [
      { kind: 'server', total: 2 }, { kind: 'database', total: 1 }, { kind: 'storage', total: 1 },
    ]);
  });

  it('incidentes: por estado y severidad (claves del catálogo), activos y activos sin técnico', async () => {
    const { incidents } = await setup().service.getSummary({}, undefined);
    assert.equal(incidents.total, 7);
    assert.deepEqual(Object.keys(incidents.byStatus), [...INCIDENT_STATUSES]);
    assert.deepEqual(Object.keys(incidents.bySeverity), [...INCIDENT_SEVERITIES]);
    assert.deepEqual(incidents.byStatus, { open: 3, in_progress: 2, resolved: 1, closed: 1 });
    assert.deepEqual(incidents.bySeverity, { low: 2, medium: 2, high: 1, critical: 2 });
    assert.equal(incidents.active, 5);
    // Activos sin ASSIGNED_TO: solo i3 (i5 tampoco tiene técnico, pero está cerrado).
    assert.equal(incidents.unassignedActive, 1);
  });

  it('recientes: cinco como máximo, reportedAt descendente y, a igual fecha, id ascendente; solo los campos previstos', async () => {
    const { incidents } = await setup().service.getSummary({}, undefined);
    assert.deepEqual(incidents.recent.map((i) => i.id), [I.i5.id, I.i4.id, I.i6.id, I.i3.id, I.i2.id]);
    assert.deepEqual(incidents.recent[2], {
      id: I.i6.id,
      title: 'Réplica lenta',
      status: 'in_progress',
      severity: 'medium',
      reportedAt: at(30).toString(),
      element: { id: E.old.id, name: 'Servidor antiguo' },
      technician: { id: T.ana.id, name: 'Ana Pérez' },
    });
    assert.equal(incidents.recent[3].technician, null);
    assert.ok(incidents.recent.every((i) => !('description' in i) && !('updatedAt' in i)));
  });

  it('técnicos: activos, inactivos y con incidentes activos (el inactivo con asignación cuenta)', async () => {
    const { technicians } = await setup().service.getSummary({}, undefined);
    assert.deepEqual({ ...technicians, workload: undefined }, { total: 4, active: 3, inactive: 1, withActiveIncidents: 3, workload: undefined });
  });

  it('carga: más incidentes activos primero, después nombre; inactivo incluido; relación repetida contada una vez', async () => {
    const { technicians } = await setup().service.getSummary({}, undefined);
    assert.deepEqual(technicians.workload, [
      { id: T.ana.id, name: 'Ana Pérez', active: true, activeIncidents: 2 }, // i1 (dos ASSIGNED_TO iguales) + i6; i4 resuelto no cuenta
      { id: T.beto.id, name: 'Beto Ruiz', active: true, activeIncidents: 1 },
      { id: T.carla.id, name: 'Carla Díaz', active: false, activeIncidents: 1 },
    ]);
  });

  it('sin email ni especialidad ni descripción en ninguna parte del resumen', async () => {
    const text = JSON.stringify(await setup().service.getSummary({}, undefined));
    for (const banned of ['@', 'email', 'specialty', 'Redes', 'description', 'interna']) {
      assert.equal(text.includes(banned), false, banned);
    }
  });

  it('límites: cinco técnicos y cinco incidentes como máximo; empate de carga resuelto por nombre y después id', async () => {
    const techs = Array.from({ length: 7 }, (_, n) => ({ id: id('b', 7 - n), name: n === 6 ? 'técnico 0' : `Técnico ${n}`, active: true }));
    const incs = techs.map((t, n) => incident(20 + n, `Inc ${n}`, 'open', 'low', at(n)));
    const { technicians, incidents } = await setup({
      technicians: techs,
      incidents: incs,
      assignedTo: incs.map((inc, n) => [inc.id, techs[n].id]),
    }).service.getSummary({}, undefined);
    assert.equal(incidents.recent.length, 5);
    assert.equal(technicians.workload.length, 5);
    // «técnico 0» y «Técnico 0» empatan sin mayúsculas: decide el nombre original ('T' < 't').
    assert.deepEqual(technicians.workload.map((t) => t.name), ['Técnico 0', 'técnico 0', 'Técnico 1', 'Técnico 2', 'Técnico 3']);
    assert.equal(technicians.withActiveIncidents, 7);
  });

  it('valores fuera del catálogo (escrituras externas): solo cuentan en el total', async () => {
    const summary = buildSummary({
      elements: [{ kind: 'mainframe', status: 'retired', total: 2 }, { kind: 'server', status: 'active', total: 1 }],
      incidents: [{ status: 'archived', severity: 'urgent', total: 3, unassigned: 3 }, { status: 'open', severity: 'low', total: 1, unassigned: 1 }],
      recent: [],
      technicians: [{ active: 'yes', total: 2, withActiveIncidents: 0 }, { active: true, total: 1, withActiveIncidents: 0 }],
      workload: [],
    }, NOW);
    assert.deepEqual([summary.elements.total, summary.elements.active, summary.elements.inactive], [3, 1, 0]);
    assert.equal(summary.elements.byKind.reduce((a, k) => a + k.total, 0), 1);
    assert.deepEqual([summary.incidents.total, summary.incidents.active, summary.incidents.unassignedActive], [4, 1, 1]);
    assert.deepEqual(summary.incidents.byStatus, { open: 1, in_progress: 0, resolved: 0, closed: 0 });
    assert.deepEqual([summary.technicians.total, summary.technicians.active, summary.technicians.inactive], [3, 1, 0]);
  });

  it('solo lectura: una sesión, una transacción executeRead, cinco consultas, ninguna escritura; sesión cerrada', async () => {
    const { db, service } = setup();
    await service.getSummary({}, undefined);
    assert.equal(db.calls.sessionsOpened, 1);
    assert.equal(db.calls.sessionsClosed, 1);
    assert.equal(db.calls.executeRead.length, 1);
    assert.equal(db.calls.executeWrite.length, 0);
    assert.deepEqual(db.calls.runs.map((r) => r.query), [Q.ELEMENT_COUNTS, Q.INCIDENT_COUNTS, Q.RECENT_INCIDENTS, Q.TECHNICIAN_COUNTS, Q.TECHNICIAN_WORKLOAD]);
    assert.deepEqual(db.calls.runs[3].params, { activeStatuses: ['open', 'in_progress'] });
    assert.deepEqual(db.calls.runs[4].params, { activeStatuses: ['open', 'in_progress'] });
  });

  it('createDashboardService no recibe cola de escritura ni runWrite', () => {
    assert.throws(() => createDashboardService({}), TypeError);
    const { service } = setup();
    assert.deepEqual(Object.keys(service), ['getSummary']);
  });

  it('parámetros de consulta o cuerpo con datos: 400 sin abrir sesión', async () => {
    const { db, service } = setup();
    await assert.rejects(service.getSummary({ limit: '50' }, undefined), ValidationError);
    await assert.rejects(service.getSummary({}, { x: 1 }), ValidationError);
    await assert.rejects(service.getSummary(['a'], undefined), ValidationError);
    assert.equal(db.calls.sessionsOpened, 0);
    await service.getSummary({}, {}); // {} equivale a sin cuerpo, como en el resto de la API
  });

  it('error de Neo4j: se propaga sin traducir y la sesión se cierra', async () => {
    const failure = Object.assign(new Error('Neo4j caído'), { code: 'ServiceUnavailable' });
    const { db, service } = setup(GRAPH, { failWith: failure });
    await assert.rejects(service.getSummary({}, undefined), (error) => error === failure);
    assert.equal(db.calls.sessionsClosed, 1);
  });

  it('generatedAt es el instante de generación (reloj inyectado), en ISO 8601', async () => {
    const { generatedAt } = await setup({}).service.getSummary({}, undefined);
    assert.equal(generatedAt, NOW.toISOString());
  });
});
