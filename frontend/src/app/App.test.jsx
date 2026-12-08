import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { API_ERROR_KINDS } from '../services/api/client.js';
import { jsonResponse, listBody, renderApp } from '../test/utils.jsx';
import { MODULES } from './modules.js';
import { shouldRetry } from './queryClient.js';

describe('Navegación', () => {
  it('la barra lateral (admin) lista los siete módulos, todos disponibles, Auditoría incluida', async () => {
    renderApp('/');
    const nav = screen.getByRole('navigation', { name: 'Navegación principal' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/', '/elements', '/relationships', '/impact', '/incidents', '/technicians', '/audit']);
    expect(within(nav).queryByText('Pronto')).not.toBeInTheDocument();
  });

  it('los siete módulos están disponibles (Técnicos y Auditoría incluidos) y cada uno declara su permiso', () => {
    expect(MODULES.filter((m) => m.available).map((m) => m.key)).toEqual(['dashboard', 'elements', 'relationships', 'impact', 'incidents', 'technicians', 'audit']);
    for (const m of MODULES) expect(typeof m.permission).toBe('string');
    expect(MODULES.filter((m) => !m.available)).toEqual([]);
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
    expect(within(backend).queryByText('Tiempo en ejecución')).not.toBeInTheDocument();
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

  it('cliente sin URL base: "Sin configurar" y ninguna llamada de red', async () => {
    const { fetchMock } = renderApp('/', { baseUrl: null });
    const backend = screen.getByRole('region', { name: 'API del backend' });
    expect(await within(backend).findByText('Sin configurar')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accesos rápidos (admin) a los seis módulos restantes, todos disponibles', async () => {
    renderApp('/');
    await screen.findByText('mapati-backend');
    const quick = screen.getByRole('navigation', { name: 'Accesos rápidos' });
    expect(within(quick).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual(['/elements', '/relationships', '/impact', '/incidents', '/technicians', '/audit']);
    for (const m of MODULES.filter((x) => x.key !== 'dashboard')) {
      expect(screen.getByText(m.summary)).toBeInTheDocument();
    }
    expect(screen.queryByText('En desarrollo')).not.toBeInTheDocument();
    expect(screen.getAllByText('Disponible')).toHaveLength(6);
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
