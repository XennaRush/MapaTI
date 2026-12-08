import { QueryClient } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from 'react-router';
import { vi } from 'vitest';

import { AppProviders } from '../app/AppProviders.jsx';
import { appRoutes } from '../app/routes.jsx';
import { createForbiddenHandler, createUnauthorizedHandler, SESSION_QUERY_KEY } from '../features/auth/session.js';
import { createApiClient } from '../services/api/client.js';

/**
 * Utilidades SOLO para pruebas: el backend se sustituye por un fetch simulado
 * que responde según la ruta. No existe nada equivalente en la aplicación.
 */

export const BASE_URL = 'http://api.test';

/** Respuesta HTTP simulada con cuerpo JSON (o sin cuerpo si body es undefined). */
export function jsonResponse(status, body) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
  });
}

/**
 * fetch simulado. `routes` asocia una ruta (sin query) a una función
 * (url: URL, init) => Response | Promise<Response>. Las claves «MÉTODO /ruta»
 * (p. ej. 'PATCH /api/elements/x') atienden ese método; una clave sin método
 * solo atiende GET; la clave '*' atiende lo que no tenga otra ruta. Registra cada llamada.
 */
export function createFetchMock(routes) {
  const fn = vi.fn(async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    const handler = routes[`${method} ${url.pathname}`] ?? (method === 'GET' ? routes[url.pathname] : undefined) ?? routes['*'];
    if (!handler) return jsonResponse(404, { status: 'error', message: 'Recurso no encontrado.' });
    return handler(url, init);
  });
  /** Llamadas con su método y cuerpo JSON ya interpretado. */
  fn.requests = () => fn.mock.calls.map(([u, init = {}]) => ({
    method: init.method ?? 'GET',
    url: new URL(u),
    body: init.body === undefined ? undefined : JSON.parse(init.body),
    headers: init.headers ?? {},
  }));
  fn.urls = () => fn.mock.calls.map(([u]) => new URL(u));
  return fn;
}

const ZERO_KINDS = ['server', 'router', 'switch', 'computer', 'database', 'application', 'service', 'firewall', 'access_point', 'storage', 'other'];

/**
 * Cuerpo de GET /api/dashboard/summary (contrato de api-dashboard.md). Sin
 * argumentos: grafo vacío. `overrides` sustituye secciones completas o parte
 * de ellas ({ elements: { total: 3 } } conserva el resto de elements).
 */
export function summaryBody(overrides = {}) {
  const base = {
    generatedAt: '2026-12-07T10:00:00.000Z',
    elements: { total: 0, active: 0, inactive: 0, byKind: ZERO_KINDS.map((kind) => ({ kind, total: 0 })) },
    incidents: {
      total: 0, active: 0, unassignedActive: 0,
      byStatus: { open: 0, in_progress: 0, resolved: 0, closed: 0 },
      bySeverity: { low: 0, medium: 0, high: 0, critical: 0 },
      recent: [],
    },
    technicians: { total: 0, active: 0, inactive: 0, withActiveIncidents: 0, workload: [] },
  };
  const data = { ...base };
  for (const key of ['elements', 'incidents', 'technicians']) data[key] = { ...base[key], ...overrides[key] };
  if (overrides.generatedAt) data.generatedAt = overrides.generatedAt;
  return { status: 'ok', data };
}

/**
 * Permisos por rol, transcritos de docs/seguridad/permissions-matrix-v1.md
 * (§3). En la aplicación los envía el backend en GET /api/me; aquí se fijan
 * para simular cada rol. permissions.test.js los compara con la matriz.
 */
const VIEWER_PERMISSIONS = ['elements:read', 'impact:run', 'incidents:read', 'technicians:read', 'dashboard:read'];
const OPERATOR_PERMISSIONS = [...VIEWER_PERMISSIONS, 'elements:write', 'elements:lifecycle', 'relationships:write',
  'incidents:write', 'incidents:transition', 'incidents:assign', 'technicians:read-contact', 'system:health'];
const ADMIN_PERMISSIONS = [...OPERATOR_PERMISSIONS, 'incidents:delete', 'technicians:write', 'technicians:lifecycle',
  'users:admin', 'audit:read'];
export const ROLE_PERMISSIONS = Object.freeze({ admin: ADMIN_PERMISSIONS, operator: OPERATOR_PERMISSIONS, viewer: VIEWER_PERMISSIONS });

/** Usuarios de sesión de prueba (forma de GET /api/me), uno por rol. */
export const TEST_USERS = Object.freeze({
  admin: Object.freeze({ id: 'aaaaaaaa-0000-4000-8000-000000000001', displayName: 'Ana Admin', role: 'admin', permissions: ADMIN_PERMISSIONS }),
  operator: Object.freeze({ id: 'aaaaaaaa-0000-4000-8000-000000000002', displayName: 'Óscar Operador', role: 'operator', permissions: OPERATOR_PERMISSIONS }),
  viewer: Object.freeze({ id: 'aaaaaaaa-0000-4000-8000-000000000003', displayName: 'Vera Consulta', role: 'viewer', permissions: VIEWER_PERMISSIONS }),
});

/** Usuario de sesión de prueba por defecto: admin (todas las acciones visibles). */
export const TEST_USER = TEST_USERS.admin;

export const healthyRoutes = {
  '/api/me': () => jsonResponse(200, { status: 'ok', data: TEST_USER }),
  '/api/dashboard/summary': () => jsonResponse(200, summaryBody()),
  '/api/health': () => jsonResponse(200, { status: 'ok', service: 'mapati-backend', timestamp: '2026-12-06T12:00:00.000Z' }),
  '/api/health/neo4j': () => jsonResponse(200, { status: 'ok', neo4j: 'connected', server: 'Neo4j/5.27-aura', timestamp: '2026-12-06T12:00:00.000Z' }),
};

export function createTestQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
}

/** Muestra la URL actual de MemoryRouter para comprobar la navegación. */
function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

/**
 * Monta la aplicación completa (rutas reales, router de datos en memoria) en
 * una URL inicial. `initialEntries` admite objetos { pathname, search, state }.
 * `strict: true` lo envuelve en React.StrictMode (como main.jsx).
 *
 * Sesión: por defecto se inyecta en la caché un usuario autenticado
 * (`session: TEST_USER`), igual que si GET /api/me ya hubiera respondido; así
 * las pruebas de cada módulo no dependen del flujo de acceso. Con
 * `session: 'fetch'` la aplicación consulta /api/me como en el navegador
 * (rutas de prueba '/api/me'). El cliente HTTP se conecta al manejador de 401
 * igual que en main.jsx.
 */
export function renderApp(path, { routes = {}, baseUrl = BASE_URL, state, strict = false, session = TEST_USER } = {}) {
  const fetchMock = createFetchMock({ ...healthyRoutes, ...routes });
  const queryClient = createTestQueryClient();
  const apiClient = createApiClient({
    baseUrl,
    fetchImpl: fetchMock,
    onUnauthorized: createUnauthorizedHandler(() => queryClient),
    onForbidden: createForbiddenHandler(() => queryClient),
  });
  if (session !== 'fetch') queryClient.setQueryData(SESSION_QUERY_KEY, session);
  const router = createMemoryRouter(
    [{ element: <><Outlet /><LocationProbe /></>, children: appRoutes }],
    { initialEntries: [state === undefined ? path : { ...splitPath(path), state }] },
  );
  const utils = render(
    <AppProviders apiClient={apiClient} queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
    { reactStrictMode: strict },
  );
  return { ...utils, fetchMock, queryClient, router };
}

function splitPath(path) {
  const i = path.indexOf('?');
  return i === -1 ? { pathname: path } : { pathname: path.slice(0, i), search: path.slice(i) };
}

/** Elemento de prueba con la forma de la API. */
export function element(overrides = {}) {
  return {
    id: '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b',
    name: 'SRV-WEB-01',
    kind: 'server',
    status: 'active',
    createdAt: '2026-12-05T10:30:00.123000000Z',
    updatedAt: '2026-12-05T10:30:00.123000000Z',
    ...overrides,
  };
}

export function listBody(items, pagination = {}) {
  const limit = pagination.limit ?? 20;
  const total = pagination.total ?? items.length;
  const page = pagination.page ?? 1;
  const totalPages = Math.ceil(total / limit);
  return {
    status: 'ok',
    data: items,
    pagination: { page, limit, total, totalPages, hasNextPage: page < totalPages, hasPreviousPage: page > 1, ...pagination },
  };
}

/**
 * Backend simulado de Element para pruebas de la interfaz, con la semántica
 * documentada en api-elementos.md: el servidor asigna id, status 'active' y
 * fechas; PATCH elimina las propiedades enviadas como null; desactivar o
 * reactivar en el estado de destino responde 409. Se usa como ruta '*'.
 *
 * También simula las relaciones con la semántica de api-relaciones.md:
 * `dependencies` son pares [dependiente, requerido] y `connections`, pares sin
 * dirección. Valida el cuerpo y las autorrelaciones (400), la existencia
 * (404), el estado activo, los duplicados y los ciclos (409), y lista los
 * vecinos (incluidos los inactivos) ordenados por nombre sin mayúsculas e id.
 */
export function createElementsBackend(initial = [], { dependencies = [], connections = [] } = {}) {
  const items = initial.map((e) => ({ ...e }));
  const deps = dependencies.map(([a, b]) => [a, b]);
  const conns = connections.map(([a, b]) => [a, b]);
  let seq = 0;
  const stamp = () => `2026-12-06T12:00:${String(++seq % 60).padStart(2, '0')}.000000000Z`;
  const notFound = () => jsonResponse(404, { status: 'error', message: 'Elemento no encontrado.' });

  const handler = (url, init = {}) => {
    const method = init.method ?? 'GET';
    const parts = url.pathname.split('/').filter(Boolean); // ['api', 'elements', id?, action?]
    if (parts[0] !== 'api' || parts[1] !== 'elements') return jsonResponse(404, { status: 'error', message: 'Recurso no encontrado.' });
    const [, , id, action] = parts;

    if (!id && method === 'GET') {
      // Filtros status y search (nombre, sin mayúsculas), orden por nombre y paginación, como el backend.
      const q = url.searchParams;
      const status = q.get('status');
      const search = q.get('search')?.toLowerCase();
      let found = items.filter((e) => (!status || e.status === status) && (!search || e.name.toLowerCase().includes(search)));
      if (q.get('sortBy') === 'name') found = [...found].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id));
      const limit = Number(q.get('limit') ?? 20);
      const page = Number(q.get('page') ?? 1);
      return jsonResponse(200, listBody(found.slice((page - 1) * limit, page * limit), { limit, page, total: found.length }));
    }
    if (!id && method === 'POST') {
      const body = JSON.parse(init.body);
      const t = stamp();
      const created = { id: `aaaaaaaa-0000-4000-8000-${String(++seq).padStart(12, '0')}`, ...body, status: 'active', createdAt: t, updatedAt: t };
      items.unshift(created);
      return jsonResponse(201, { status: 'ok', data: created });
    }
    const target = items.find((e) => e.id === id);
    if (!target) return notFound();
    if (action === 'dependencies' || action === 'connections') return relationships(method, target, action, parts[4], init);
    if (action === 'impact' && method === 'GET' && parts.length === 4) return jsonResponse(200, impact(target));
    if (!action && method === 'GET') return jsonResponse(200, { status: 'ok', data: target });
    if (!action && method === 'PATCH') {
      for (const [k, v] of Object.entries(JSON.parse(init.body))) {
        if (v === null) delete target[k];
        else target[k] = v;
      }
      target.updatedAt = stamp();
      return jsonResponse(200, { status: 'ok', data: target });
    }
    if (method === 'POST' && (action === 'deactivate' || action === 'reactivate')) {
      const from = action === 'deactivate' ? 'active' : 'inactive';
      if (target.status !== from) {
        return jsonResponse(409, { status: 'error', message: action === 'deactivate' ? 'El elemento ya está inactivo.' : 'El elemento ya está activo.' });
      }
      target.status = action === 'deactivate' ? 'inactive' : 'active';
      target.updatedAt = stamp();
      return jsonResponse(200, { status: 'ok', data: target, warnings: [] });
    }
    return jsonResponse(404, { status: 'error', message: 'Recurso no encontrado.' });
  };
  const error = (status, message) => jsonResponse(status, { status: 'error', message });
  const neighbor = (e) => ({ name: e.name, id: e.id, kind: e.kind, status: e.status });
  const byName = (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id);
  const find = (id) => items.find((e) => e.id === id);
  const neighbors = (ids) => ids.map(find).map(neighbor).sort(byName);
  const connected = (a, b) => conns.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const reaches = (from, to, seen = new Set()) => {
    if (from === to) return true;
    seen.add(from);
    return deps.some(([x, y]) => x === from && !seen.has(y) && reaches(y, to, seen));
  };

  function relationships(method, target, collection, otherId, init) {
    const isDep = collection === 'dependencies';
    if (method === 'GET' && otherId === undefined) {
      const data = isDep
        ? { elementId: target.id, dependsOn: neighbors(deps.filter(([a]) => a === target.id).map(([, b]) => b)), dependents: neighbors(deps.filter(([, b]) => b === target.id).map(([a]) => a)) }
        : { elementId: target.id, connections: neighbors(conns.filter(([a, b]) => a === target.id || b === target.id).map(([a, b]) => (a === target.id ? b : a))) };
      return jsonResponse(200, { status: 'ok', data });
    }
    const field = isDep ? 'requiredId' : 'elementId';
    if (method === 'POST' && otherId === undefined) {
      const body = JSON.parse(init.body ?? '{}');
      const keys = Object.keys(body);
      if (keys.length !== 1 || typeof body[field] !== 'string' || body[field] === '') {
        return error(400, `Datos de ${isDep ? 'la dependencia' : 'la conexión'} no válidos: ${field} es obligatorio.`);
      }
      const other = body[field].toLowerCase();
      if (other === target.id) return error(400, isDep ? 'Un elemento no puede depender de sí mismo.' : 'Un elemento no puede conectarse consigo mismo.');
      const found = find(other);
      if (!found) return error(404, isDep ? 'El elemento requerido no existe.' : 'El elemento a conectar no existe.');
      if (target.status !== 'active') return error(409, isDep ? 'El elemento dependiente está inactivo y no admite dependencias nuevas.' : 'El elemento está inactivo y no admite conexiones nuevas.');
      if (found.status !== 'active') return error(409, isDep ? 'El elemento requerido está inactivo y no admite dependencias nuevas.' : 'El elemento a conectar está inactivo y no admite conexiones nuevas.');
      if (isDep) {
        if (deps.some(([a, b]) => a === target.id && b === other)) return error(409, 'La dependencia ya existe.');
        if (reaches(other, target.id)) return error(409, 'No se puede crear la dependencia: generaría un ciclo de dependencias (DEPENDS_ON).');
        deps.push([target.id, other]);
        return jsonResponse(201, { status: 'ok', data: { dependentId: target.id, requiredId: other } });
      }
      if (connected(target.id, other)) return error(409, 'Los elementos ya están conectados.');
      conns.push(target.id < other ? [target.id, other] : [other, target.id]);
      return jsonResponse(201, { status: 'ok', data: { elementId: target.id, connectedElementId: other } });
    }
    if (method === 'DELETE' && otherId !== undefined) {
      if (init.body !== undefined) return error(400, 'El cuerpo de la solicitud debe estar vacío.');
      if (!find(otherId)) return error(404, isDep ? 'El elemento requerido no existe.' : 'El elemento a conectar no existe.');
      const list = isDep ? deps : conns;
      const i = list.findIndex(([a, b]) => (a === target.id && b === otherId) || (!isDep && a === otherId && b === target.id));
      if (i === -1) return error(404, isDep ? 'La dependencia no existe.' : 'La conexión no existe.');
      list.splice(i, 1);
      return new Response(null, { status: 204 });
    }
    return error(404, 'Recurso no encontrado.');
  }

  /**
   * Análisis de impacto con la semántica de api-impacto.md (referencia, como
   * backend/test/helpers/fake-impact-graph.js): búsqueda en anchura desde F por
   * DEPENDS_ON invertido, solo por elementos activos; distancia mínima;
   * hasta 10 niveles; truncado si y solo si algún dependiente está a 11.
   * Orden: depth, name por código de carácter, id.
   */
  function impact(failed) {
    const LIMIT = 10;
    if (failed.status !== 'active') {
      return {
        status: 'ok',
        data: { elementId: failed.id, analyzed: false, affected: [], depthLimit: LIMIT, truncated: null },
        warnings: [{ code: 'ELEMENT_INACTIVE', message: 'No se ejecutó el análisis porque el elemento está inactivo y no forma parte de la infraestructura vigente.' }],
      };
    }
    const dist = new Map([[failed.id, 0]]);
    let frontier = [failed.id];
    for (let d = 1; d <= LIMIT + 1 && frontier.length > 0; d += 1) {
      const next = [];
      for (const id of frontier) {
        for (const [dependent, required] of deps) {
          if (required !== id || dist.has(dependent) || find(dependent)?.status !== 'active') continue;
          dist.set(dependent, d);
          next.push(dependent);
        }
      }
      frontier = next;
    }
    const codeOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const affected = [...dist].filter(([, d]) => d >= 1 && d <= LIMIT)
      .map(([id, depth]) => {
        const e = find(id);
        return { id, name: e.name, kind: e.kind, depth, impactType: depth === 1 ? 'direct' : 'indirect' };
      })
      .sort((a, b) => a.depth - b.depth || codeOrder(a.name, b.name) || codeOrder(a.id, b.id));
    const truncated = [...dist.values()].some((d) => d === LIMIT + 1);
    return {
      status: 'ok',
      data: { elementId: failed.id, analyzed: true, affected, depthLimit: LIMIT, truncated },
      warnings: truncated ? [{ code: 'IMPACT_TRUNCATED', message: 'El análisis es parcial: existen dependientes activos a más de 10 niveles que no aparecen en el resultado.' }] : [],
    };
  }

  return { items, deps, conns, handler };
}

/** Promesa controlable desde la prueba (respuestas que tardan). */
export function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}
