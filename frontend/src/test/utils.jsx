import { QueryClient } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { vi } from 'vitest';

import { AppProviders } from '../app/AppProviders.jsx';
import { AppRoutes } from '../app/AppRoutes.jsx';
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
 * (url: URL) => Response | Promise<Response>. Registra cada llamada.
 */
export function createFetchMock(routes) {
  const fn = vi.fn(async (input) => {
    const url = new URL(input);
    const handler = routes[url.pathname];
    if (!handler) return jsonResponse(404, { status: 'error', message: 'Recurso no encontrado.' });
    return handler(url);
  });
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

/** Monta la aplicación completa (rutas reales) en una URL inicial. */
export function renderApp(path, { routes = {}, baseUrl = BASE_URL } = {}) {
  const fetchMock = createFetchMock({ ...healthyRoutes, ...routes });
  const apiClient = createApiClient({ baseUrl, fetchImpl: fetchMock });
  const queryClient = createTestQueryClient();
  const utils = render(
    <AppProviders apiClient={apiClient} queryClient={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
        <LocationProbe />
      </MemoryRouter>
    </AppProviders>,
  );
  return { ...utils, fetchMock, queryClient };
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
