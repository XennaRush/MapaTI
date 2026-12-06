import { QueryClient } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from 'react-router';
import { vi } from 'vitest';

import { AppProviders } from '../app/AppProviders.jsx';
import { appRoutes } from '../app/routes.jsx';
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

export const healthyRoutes = {
  '/api/health': () => jsonResponse(200, { status: 'ok', service: 'mapati-backend', timestamp: '2026-12-06T12:00:00.000Z', uptimeSeconds: 3725 }),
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
 */
export function renderApp(path, { routes = {}, baseUrl = BASE_URL, state } = {}) {
  const fetchMock = createFetchMock({ ...healthyRoutes, ...routes });
  const apiClient = createApiClient({ baseUrl, fetchImpl: fetchMock });
  const queryClient = createTestQueryClient();
  const router = createMemoryRouter(
    [{ element: <><Outlet /><LocationProbe /></>, children: appRoutes }],
    { initialEntries: [state === undefined ? path : { ...splitPath(path), state }] },
  );
  const utils = render(
    <AppProviders apiClient={apiClient} queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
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
 */
export function createElementsBackend(initial = []) {
  const items = initial.map((e) => ({ ...e }));
  let seq = 0;
  const stamp = () => `2026-12-06T12:00:${String(++seq % 60).padStart(2, '0')}.000000000Z`;
  const notFound = () => jsonResponse(404, { status: 'error', message: 'Elemento no encontrado.' });

  const handler = (url, init = {}) => {
    const method = init.method ?? 'GET';
    const parts = url.pathname.split('/').filter(Boolean); // ['api', 'elements', id?, action?]
    if (parts[0] !== 'api' || parts[1] !== 'elements') return jsonResponse(404, { status: 'error', message: 'Recurso no encontrado.' });
    const [, , id, action] = parts;

    if (!id && method === 'GET') {
      const status = url.searchParams.get('status');
      return jsonResponse(200, listBody(items.filter((e) => !status || e.status === status)));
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
  return { items, handler };
}

/** Promesa controlable desde la prueba (respuestas que tardan). */
export function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}
