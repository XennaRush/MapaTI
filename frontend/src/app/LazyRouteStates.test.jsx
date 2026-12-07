import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createIncidentsBackend } from '../test/incidentsBackend.js';
import { createElementsBackend, deferred, renderApp } from '../test/utils.jsx';

/*
 * Estado de carga de una ruta diferida abierta directamente por URL (primera
 * carga de la página): RouteLoading dentro del layout. El módulo se retiene
 * con una promesa controlada por la prueba, sin temporizadores.
 */
const lazy = vi.hoisted(() => ({ gate: null }));
vi.mock('../features/incidents/IncidentsRoutes.js', async (importOriginal) => {
  if (lazy.gate) await lazy.gate;
  return importOriginal();
});

describe('Ruta diferida abierta por URL', () => {
  it('muestra el estado de carga dentro del layout (sin pantalla en blanco) y después la página', async () => {
    const gate = deferred();
    lazy.gate = gate.promise;
    const elements = createElementsBackend([]);
    const backend = createIncidentsBackend({ elements: elements.items, incidents: [], technicians: [] });
    renderApp('/incidents', { routes: { '*': (url, init) => (url.pathname.startsWith('/api/incidents') ? backend.handler(url, init) : elements.handler(url, init)) } });

    const loading = await screen.findByText('Cargando la sección…');
    expect(loading).toHaveAttribute('role', 'status');
    expect(loading.closest('main')).not.toBeNull();
    // Barra lateral y superior visibles mientras tanto.
    expect(screen.getByRole('navigation', { name: 'Navegación principal' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Estado de conexión' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();

    gate.resolve();
    expect(await screen.findByRole('heading', { level: 1, name: 'Incidentes' })).toBeInTheDocument();
    expect(screen.queryByText('Cargando la sección…')).not.toBeInTheDocument();
    expect(await screen.findByText('Todavía no hay incidentes registrados')).toBeInTheDocument();
  });

  it('/relationships conserva su carga diferida con el mismo estado de carga', async () => {
    renderApp('/relationships', { routes: { '*': createElementsBackend([]).handler } });
    expect(screen.getByText('Cargando la sección…')).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Navegación principal' })).getByRole('link', { name: /^Relaciones/ })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: /Relaciones|Explorador/ })).toBeInTheDocument();
    expect(screen.queryByText('Cargando la sección…')).not.toBeInTheDocument();
  });
});
