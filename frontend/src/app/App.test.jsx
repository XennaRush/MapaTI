import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { API_ERROR_KINDS } from '../services/api/client.js';
import { jsonResponse, listBody, renderApp } from '../test/utils.jsx';
import { MODULES } from './modules.js';
import { shouldRetry } from './queryClient.js';

describe('Navegación', () => {
  it('la barra lateral lista los seis módulos y marca los no disponibles', async () => {
    renderApp('/');
    const nav = screen.getByRole('navigation', { name: 'Navegación principal' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/', '/elements', '/relationships', '/impact', '/incidents', '/technicians']);
    expect(within(nav).getAllByText('Pronto')).toHaveLength(1);
  });

  it('Panel, Elementos, Relaciones, Análisis de impacto e Incidentes están disponibles; Técnicos sigue pendiente', () => {
    expect(MODULES.filter((m) => m.available).map((m) => m.key)).toEqual(['dashboard', 'elements', 'relationships', 'impact', 'incidents']);
    expect(MODULES.filter((m) => !m.available).map((m) => m.key)).toEqual(['technicians']);
  });

  it('navega a Elementos y marca el enlace activo', async () => {
    const user = userEvent.setup();
    renderApp('/', { routes: { '/api/elements': () => jsonResponse(200, listBody([])) } });
    const nav = screen.getByRole('navigation', { name: 'Navegación principal' });
    await user.click(within(nav).getByRole('link', { name: /Elementos/ }));
    expect(screen.getByTestId('location')).toHaveTextContent('/elements');
    expect(within(nav).getByRole('link', { name: /Elementos/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('heading', { level: 1, name: 'Elementos' })).toBeInTheDocument();
  });

  it.each(['technicians'])('/%s muestra "En desarrollo" sin datos ni llamadas a su API', async (key) => {
    const { fetchMock } = renderApp(`/${key}`);
    expect(screen.getByText('La interfaz de este módulo todavía no está disponible')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    // Solo las comprobaciones de salud de la barra superior.
    expect(fetchMock.urls().every((u) => u.pathname.startsWith('/api/health'))).toBe(true);
  });

  it('ruta desconocida: página no encontrada', () => {
    renderApp('/no-existe');
    expect(screen.getByText('Página no encontrada', { selector: 'p' })).toBeInTheDocument();
  });

  it('la barra superior indica la sección y el estado de conexión', async () => {
    renderApp('/elements', { routes: { '/api/elements': () => jsonResponse(200, listBody([])) } });
    const status = screen.getByLabelText('Estado de conexión');
    expect(await within(status).findByTitle('Backend: en línea')).toBeInTheDocument();
    expect(await within(status).findByTitle('Neo4j: en línea')).toBeInTheDocument();
    expect(screen.getByText('Elementos', { selector: 'span[class*=breadcrumbCurrent]' })).toBeInTheDocument();
  });
});

describe('Panel', () => {
  it('muestra el estado real del backend y de Neo4j', async () => {
    renderApp('/');
    const backend = screen.getByRole('region', { name: 'API del backend' });
    expect(await within(backend).findByText('En línea')).toBeInTheDocument();
    expect(within(backend).getByText('mapati-backend')).toBeInTheDocument();
    expect(within(backend).getByText('1 h 2 min')).toBeInTheDocument();
    const neo4j = screen.getByRole('region', { name: 'Base de datos Neo4j' });
    expect(await within(neo4j).findByText('Conectada')).toBeInTheDocument();
    expect(within(neo4j).getByText('Neo4j/5.27-aura')).toBeInTheDocument();
  });

  it('Neo4j no disponible (503 documentado): estado "Sin conexión" con el mensaje del backend', async () => {
    renderApp('/', {
      routes: {
        '/api/health/neo4j': () => jsonResponse(503, { status: 'error', neo4j: 'unreachable', message: 'No fue posible conectar con la base de datos.', timestamp: 't' }),
      },
    });
    const neo4j = screen.getByRole('region', { name: 'Base de datos Neo4j' });
    expect(await within(neo4j).findByText('Sin conexión')).toBeInTheDocument();
    expect(within(neo4j).getByText('No fue posible conectar con la base de datos.')).toBeInTheDocument();
  });

  it('backend detenido: ambas tarjetas sin conexión', async () => {
    const down = () => { throw new TypeError('Failed to fetch'); };
    renderApp('/', { routes: { '/api/health': down, '/api/health/neo4j': down } });
    const backend = screen.getByRole('region', { name: 'API del backend' });
    expect(await within(backend).findByText('Sin conexión')).toBeInTheDocument();
    expect(within(backend).getByText('No se pudo conectar con el backend. Comprueba que está en ejecución.')).toBeInTheDocument();
  });

  it('sin VITE_API_BASE_URL: "Sin configurar" y ninguna llamada de red', async () => {
    const { fetchMock } = renderApp('/', { baseUrl: null });
    const backend = screen.getByRole('region', { name: 'API del backend' });
    expect(await within(backend).findByText('Sin configurar')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('no muestra conteos ni estadísticas: el backend no los ofrece', async () => {
    renderApp('/');
    await screen.findByText('mapati-backend');
    for (const m of MODULES.filter((x) => x.key !== 'dashboard')) {
      expect(screen.getByText(m.summary)).toBeInTheDocument();
    }
    expect(screen.getAllByText('En desarrollo')).toHaveLength(1);
    expect(screen.getAllByText('Disponible')).toHaveLength(4);
  });
});

describe('política de reintentos', () => {
  it('reintenta una vez solo errores transitorios', () => {
    expect(shouldRetry(0, { kind: API_ERROR_KINDS.NETWORK })).toBe(true);
    expect(shouldRetry(0, { kind: API_ERROR_KINDS.TIMEOUT })).toBe(true);
    expect(shouldRetry(0, { kind: API_ERROR_KINDS.HTTP, status: 503 })).toBe(true);
    expect(shouldRetry(1, { kind: API_ERROR_KINDS.NETWORK })).toBe(false);
    expect(shouldRetry(0, { kind: API_ERROR_KINDS.HTTP, status: 400 })).toBe(false);
    expect(shouldRetry(0, { kind: API_ERROR_KINDS.HTTP, status: 404 })).toBe(false);
    expect(shouldRetry(0, { kind: API_ERROR_KINDS.CONFIG })).toBe(false);
  });
});
