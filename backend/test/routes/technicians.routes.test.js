import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import express from 'express';

import { WriteQueue } from '../../src/infrastructure/write-queue.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler.js';
import { createIncidentsRouter } from '../../src/routes/incidents.routes.js';
import { createTechniciansRouter } from '../../src/routes/technicians.routes.js';
import { createIncidentService, INCIDENT_MESSAGES as IM } from '../../src/services/incident.service.js';
import { createTechnicianService, TECHNICIAN_MESSAGES as TM } from '../../src/services/technician.service.js';
import { EMPTY_BODY_MESSAGE } from '../../src/validation/element.validation.js';
import { asUser, TEST_USERS } from '../helpers/test-actor.js';
import { createFakeDb } from '../helpers/fake-neo4j.js';
import { createIncidentGraph } from '../helpers/fake-incident-graph.js';
import { combineOnRun, createTechnicianStore } from '../helpers/fake-technician-store.js';

/**
 * Pruebas HTTP dentro del proceso: Express, routers, servicios y manejador de
 * errores reales, con la MISMA cola global para técnicos e incidentes. Neo4j
 * está simulado por un único grafo en memoria (técnicos compartidos con el
 * grafo de incidentes). No demuestra el comportamiento real de Neo4j.
 */

const EL = '11111111-1111-4111-8111-111111111111';
const MISSING = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

let server;
let baseUrl;
let graph;
let db;
let services;
/** Usuario de las peticiones (req.user); por defecto admin. */
let currentUser = TEST_USERS.admin;

function reset() {
  graph = createIncidentGraph({ elements: [{ id: EL, name: 'NAS-01', kind: 'storage', status: 'active' }] });
  const store = createTechnicianStore(graph.technicians);
  db = createFakeDb({ onRun: combineOnRun(store.onRun, graph.onRun) });
  const writeQueue = new WriteQueue();
  services = {
    technician: createTechnicianService({ openSession: db.openSession, writeQueue }),
    incident: createIncidentService({ openSession: db.openSession, writeQueue }),
  };
}

function buildApp() {
  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use(asUser(() => currentUser));
  const proxy = (key) => new Proxy({}, { get: (_, name) => (...args) => services[key][name](...args) });
  app.use('/api/incidents', createIncidentsRouter(proxy('incident')));
  app.use('/api/technicians', createTechniciansRouter(proxy('technician')));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

async function request(method, path, body, headers = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.headers['content-type'] ??= 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, init);
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, body: text ? JSON.parse(text) : undefined };
}

function assertError(res, status, message) {
  assert.equal(res.status, status, res.text);
  assert.equal(res.body.status, 'error');
  if (message !== undefined) assert.equal(res.body.message, message);
}

const createTechnician = async (body) => {
  const res = await request('POST', '/api/technicians', body);
  assert.equal(res.status, 201, res.text);
  return res.body.data;
};
const createIncident = async () => {
  const res = await request('POST', '/api/incidents', { title: 'Falla', severity: 'high', elementId: EL });
  assert.equal(res.status, 201, res.text);
  return res.body.data;
};

describe('API de técnicos', () => {
  before(async () => {
    server = buildApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    currentUser = TEST_USERS.admin;
    reset();
  });

  describe('email por rol (technicians:read-contact, D-6)', () => {
    it('viewer no recibe la propiedad email en listado ni en detalle; operator y admin sí', async () => {
      const ana = await createTechnician({ name: 'Ana', email: 'ana@example.com' });
      currentUser = TEST_USERS.viewer;
      const list = await request('GET', '/api/technicians');
      assert.equal(list.status, 200);
      assert.ok(list.body.data.length > 0);
      for (const t of list.body.data) assert.ok(!Object.hasOwn(t, 'email'), 'sin la propiedad, no solo vacía');
      const one = await request('GET', `/api/technicians/${ana.id}`);
      assert.ok(!Object.hasOwn(one.body.data, 'email'));
      assert.doesNotMatch(list.text + one.text, /ana@example\.com/);

      for (const role of ['operator', 'admin']) {
        currentUser = TEST_USERS[role];
        assert.equal((await request('GET', `/api/technicians/${ana.id}`)).body.data.email, 'ana@example.com', role);
      }
    });

    it('viewer: las respuestas de incidentes con técnico no incluyen email', async () => {
      const ana = await createTechnician({ name: 'Ana', email: 'ana@example.com' });
      const incident = await createIncident();
      assert.equal((await request('PUT', `/api/incidents/${incident.id}/technician`, { technicianId: ana.id })).status, 200);
      currentUser = TEST_USERS.viewer;
      const res = await request('GET', `/api/incidents/${incident.id}`);
      assert.equal(res.body.data.technician.id, ana.id);
      assert.doesNotMatch(res.text, /@/);
    });

    it('viewer y operator no pueden crear técnicos (403); admin sí', async () => {
      for (const role of ['viewer', 'operator']) {
        currentUser = TEST_USERS[role];
        assert.equal((await request('POST', '/api/technicians', { name: 'X' })).status, 403, role);
      }
      currentUser = TEST_USERS.admin;
      assert.equal((await request('POST', '/api/technicians', { name: 'X' })).status, 201);
    });
  });

  describe('POST /api/technicians', () => {
    it('201 con Location, active true y email normalizado', async () => {
      const res = await request('POST', '/api/technicians', { name: 'Ana', specialty: 'Redes', email: ' ANA@Example.com ' });
      assert.equal(res.status, 201);
      assert.equal(res.headers.get('location'), `/api/technicians/${res.body.data.id}`);
      assert.deepEqual(res.body, {
        status: 'ok',
        data: { id: res.body.data.id, name: 'Ana', specialty: 'Redes', email: 'ana@example.com', active: true },
      });
    });

    it('400 por validación; 409 por email repetido', async () => {
      const bad = await request('POST', '/api/technicians', { name: '', active: false, email: 'x' });
      assertError(bad, 400);
      assert.match(bad.body.message, /no se permite enviar active/);
      assert.match(bad.body.message, /email no tiene un formato válido/);
      await createTechnician({ name: 'Ana', email: 'ana@example.com' });
      assertError(await request('POST', '/api/technicians', { name: 'Otra', email: 'Ana@Example.com' }), 409, TM.EMAIL_IN_USE);
    });
  });

  describe('GET', () => {
    it('/api/technicians/:id: 200, 404 y 400', async () => {
      const t = await createTechnician({ name: 'Ana' });
      const ok = await request('GET', `/api/technicians/${t.id}`);
      assert.deepEqual(ok.body, { status: 'ok', data: { id: t.id, name: 'Ana', active: true } });
      assertError(await request('GET', `/api/technicians/${MISSING}`), 404, TM.NOT_FOUND);
      assertError(await request('GET', '/api/technicians/x'), 400, 'El identificador del técnico no es un UUID válido.');
    });

    it('/api/technicians: data, pagination, filtros y 400', async () => {
      await createTechnician({ name: 'beto' });
      await createTechnician({ name: 'Ana' });
      const res = await request('GET', '/api/technicians?limit=1');
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data.map((t) => t.name), ['Ana']);
      assert.deepEqual(res.body.pagination, { page: 1, limit: 1, total: 2, totalPages: 2, hasNextPage: true, hasPreviousPage: false });
      const filtered = await request('GET', '/api/technicians?active=false');
      assert.deepEqual(filtered.body.data, []);
      assertError(await request('GET', '/api/technicians?active=yes'), 400);
      assertError(await request('GET', '/api/technicians?limit=101'), 400);
    });
  });

  describe('desactivar y reactivar', () => {
    it('200 y 409 al repetir; cuerpo con datos 400; sin DELETE', async () => {
      const t = await createTechnician({ name: 'Ana' });
      const off = await request('POST', `/api/technicians/${t.id}/deactivate`);
      assert.equal(off.status, 200);
      assert.equal(off.body.data.active, false);
      assertError(await request('POST', `/api/technicians/${t.id}/deactivate`), 409, TM.ALREADY_INACTIVE);
      assertError(await request('POST', `/api/technicians/${t.id}/reactivate`, { x: 1 }), 400, EMPTY_BODY_MESSAGE);
      assert.equal((await request('POST', `/api/technicians/${t.id}/reactivate`, {})).body.data.active, true);
      assertError(await request('DELETE', `/api/technicians/${t.id}`), 404, 'Recurso no encontrado.');
    });
  });

  describe('PATCH /api/technicians/:id', () => {
    it('200 con el técnico editado; omitidos conservados; null elimina; email normalizado', async () => {
      const t = await createTechnician({ name: 'Ana', specialty: 'Redes', email: 'ana@example.com' });
      const res = await request('PATCH', `/api/technicians/${t.id}`, { name: ' Ana Pérez ', email: ' Ana.Perez@Example.COM ' });
      assert.equal(res.status, 200, res.text);
      assert.deepEqual(res.body, { status: 'ok', data: { id: t.id, name: 'Ana Pérez', specialty: 'Redes', email: 'ana.perez@example.com', active: true } });
      const cleared = await request('PATCH', `/api/technicians/${t.id}`, { specialty: null, email: '' });
      assert.deepEqual(cleared.body.data, { id: t.id, name: 'Ana Pérez', active: true });
      assert.deepEqual((await request('GET', `/api/technicians/${t.id}`)).body.data, cleared.body.data);
    });

    it('400 (validación, id, active, fechas, desconocidos, {}), 404 y 409 por email de otro técnico', async () => {
      const ana = await createTechnician({ name: 'Ana', email: 'ana@example.com' });
      const beto = await createTechnician({ name: 'Beto' });
      for (const body of [{}, { name: '' }, { active: false }, { id: ana.id }, { updatedAt: 'x' }, { phone: '1' }, { email: 'no' }]) {
        assertError(await request('PATCH', `/api/technicians/${beto.id}`, body), 400);
      }
      assertError(await request('PATCH', '/api/technicians/x', { name: 'A' }), 400, 'El identificador del técnico no es un UUID válido.');
      assertError(await request('PATCH', `/api/technicians/${MISSING}`, { name: 'A' }), 404, TM.NOT_FOUND);
      assertError(await request('PATCH', `/api/technicians/${beto.id}`, { email: 'ANA@example.com' }), 409, TM.EMAIL_IN_USE);
      assert.equal((await request('GET', `/api/technicians/${beto.id}`)).body.data.email, undefined);
      // Su propio email no es conflicto.
      assert.equal((await request('PATCH', `/api/technicians/${ana.id}`, { email: 'Ana@Example.com' })).status, 200);
    });

    it('cuerpo que no es JSON: 400; error inesperado: 500 sin detalles', async () => {
      const t = await createTechnician({ name: 'Ana' });
      const notJson = await request('PATCH', `/api/technicians/${t.id}`, '{"name":"B"}', { 'content-type': 'text/plain' });
      assertError(notJson, 400);
      services.technician = { forActor() { return this; }, updateTechnician: async () => { throw new Error('Neo4j: detalle interno'); } };
      const boom = await request('PATCH', `/api/technicians/${t.id}`, { name: 'B' });
      assertError(boom, 500, 'Error interno del servidor.');
      assert.doesNotMatch(boom.text, /detalle interno/);
    });

    it('editar (activo o inactivo) conserva active y las ASSIGNED_TO; el incidente muestra el nombre nuevo sin email', async () => {
      const ana = await createTechnician({ name: 'Ana', email: 'ana@example.com' });
      const incident = await createIncident();
      await request('PUT', `/api/incidents/${incident.id}/technician`, { technicianId: ana.id });
      await request('POST', `/api/technicians/${ana.id}/deactivate`);
      const edited = await request('PATCH', `/api/technicians/${ana.id}`, { name: 'Ana Pérez', email: 'ana.perez@example.com' });
      assert.equal(edited.status, 200);
      assert.equal(edited.body.data.active, false);
      assert.equal(graph.assignedTo.get(incident.id), ana.id);
      const read = await request('GET', `/api/incidents/${incident.id}`);
      assert.deepEqual(read.body.data.technician, { id: ana.id, name: 'Ana Pérez', active: false });
      assert.doesNotMatch(read.text, /example\.com/);
    });
  });

  describe('flujo completo de ASSIGNED_TO solo con la API', () => {
    it('registrar, consultar, asignar, reasignar, rechazar y desasignar', async () => {
      // Registrar dos técnicos y obtener sus UUID desde la API.
      await createTechnician({ name: 'Ana', specialty: 'Almacenamiento' });
      await createTechnician({ name: 'Beto' });
      const list = await request('GET', '/api/technicians?search=an');
      const ana = list.body.data[0];
      assert.equal(ana.name, 'Ana');
      const beto = (await request('GET', '/api/technicians?search=beto')).body.data[0];
      const incident = await createIncident();

      // Asignar y observar el técnico en el incidente.
      const assigned = await request('PUT', `/api/incidents/${incident.id}/technician`, { technicianId: ana.id });
      assert.equal(assigned.status, 200);
      assert.deepEqual(assigned.body.data.technician, { id: ana.id, name: 'Ana', active: true });
      const read = await request('GET', `/api/incidents/${incident.id}`);
      assert.deepEqual(read.body.data.technician, { id: ana.id, name: 'Ana', active: true });
      assert.equal(graph.assignedTo.get(incident.id), ana.id); // dirección Incident -> Technician

      // Sin duplicados: repetir la misma asignación es 409 y no escribe.
      assertError(await request('PUT', `/api/incidents/${incident.id}/technician`, { technicianId: ana.id }), 409,
        IM.ALREADY_ASSIGNED);

      // Reasignar: sustituye la relación (cardinalidad 0..1).
      const reassigned = await request('PUT', `/api/incidents/${incident.id}/technician`, { technicianId: beto.id });
      assert.equal(reassigned.body.data.technician.id, beto.id);
      assert.equal(graph.assignedTo.get(incident.id), beto.id);

      // Técnico inexistente e inactivo.
      assertError(await request('PUT', `/api/incidents/${incident.id}/technician`, { technicianId: MISSING }), 404,
        IM.TECHNICIAN_NOT_FOUND);
      await request('POST', `/api/technicians/${ana.id}/deactivate`);
      assertError(await request('PUT', `/api/incidents/${incident.id}/technician`, { technicianId: ana.id }), 409,
        IM.TECHNICIAN_INACTIVE);

      // Un técnico desactivado conserva sus asignaciones existentes (6.11, 6.13).
      await request('POST', `/api/technicians/${beto.id}/deactivate`);
      const kept = await request('GET', `/api/incidents/${incident.id}`);
      assert.deepEqual(kept.body.data.technician, { id: beto.id, name: 'Beto', active: false });

      // Desasignar.
      const unassigned = await request('DELETE', `/api/incidents/${incident.id}/technician`);
      assert.equal(unassigned.status, 200);
      assert.equal(unassigned.body.data.technician, null);
      assertError(await request('DELETE', `/api/incidents/${incident.id}/technician`), 404, IM.NOT_ASSIGNED);
      assert.equal(graph.technicians.size, 2); // nunca se borran técnicos
    });

    it('incidente en estado incompatible: 409 al asignar y desasignar', async () => {
      const ana = await createTechnician({ name: 'Ana' });
      const incident = await createIncident();
      await request('PUT', `/api/incidents/${incident.id}/technician`, { technicianId: ana.id });
      await request('POST', `/api/incidents/${incident.id}/start`);
      await request('POST', `/api/incidents/${incident.id}/resolve`);
      assertError(await request('PUT', `/api/incidents/${incident.id}/technician`, { technicianId: ana.id }), 409,
        IM.ASSIGNMENT_NOT_ALLOWED);
      assertError(await request('DELETE', `/api/incidents/${incident.id}/technician`), 409, IM.ASSIGNMENT_NOT_ALLOWED);
      const resolved = await request('GET', `/api/incidents/${incident.id}`);
      assert.equal(resolved.body.data.technician.id, ana.id); // la asignación se conserva
    });
  });
});
