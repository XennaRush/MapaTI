import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { createIncidentsBackend, storedIncident, technician } from '../test/incidentsBackend.js';
import { createElementsBackend, deferred, element, renderApp } from '../test/utils.jsx';

/*
 * Carga diferida de la administración de técnicos. Igual que
 * IncidentsLazy.test.jsx: el módulo de entrada se sustituye por uno que cuenta
 * sus cargas y puede retenerse con una promesa (sin temporizadores).
 */
const lazy = vi.hoisted(() => ({ loads: 0, gate: null }));
vi.mock('../features/technicians/TechniciansRoutes.js', async (importOriginal) => {
  lazy.loads += 1;
  if (lazy.gate) await lazy.gate;
  return importOriginal();
});

// Cytoscape sin lienzo (jsdom), para abrir el explorador gráfico.
vi.mock('cytoscape', async (importOriginal) => {
  const real = (await importOriginal()).default;
  return { default: (options) => real({ ...options, container: undefined, headless: true, styleEnabled: true }) };
});

const NAS = element({ id: '11111111-1111-4111-8111-111111111111', name: 'NAS-01', kind: 'storage' });
const ANA = technician();
const INCIDENT = storedIncident({ id: '9a1b2c3d-0000-4000-8000-000000000001', elementId: NAS.id, technicianId: ANA.id });

function setup(path) {
  const elements = createElementsBackend([NAS]);
  const backend = createIncidentsBackend({ elements: elements.items, incidents: [INCIDENT], technicians: [ANA] });
  const route = (url, init) => (url.pathname.startsWith('/api/incidents') || url.pathname.startsWith('/api/technicians')
    ? backend.handler(url, init) : elements.handler(url, init));
  const user = userEvent.setup();
  return { ...renderApp(path, { routes: { '*': route } }), user };
}

const nav = () => screen.getByRole('navigation', { name: 'Navegación principal' });
const navLink = (name) => within(nav()).getByRole('link', { name: new RegExp(`^${name}`) });
const h1 = (name) => screen.findByRole('heading', { level: 1, name });

describe('Technician Management con carga diferida', () => {
  it('Panel, Elementos, Relaciones, Análisis de impacto e Incidentes (con su selector de técnicos) no la descargan; /technicians la descarga una vez para sus tres rutas', async () => {
    const { user } = setup('/');
    await h1('Panel de MapaTI');
    await user.click(navLink('Elementos'));
    await screen.findByRole('link', { name: 'NAS-01' });
    await user.click(navLink('Relaciones'));
    await h1(/Relaciones|Explorador/);
    await user.click(navLink('Análisis de impacto'));
    await h1('Análisis de impacto');
    await user.click(navLink('Incidentes'));
    await user.click(await screen.findByRole('link', { name: INCIDENT.title }));
    await h1(new RegExp(INCIDENT.title));
    await user.click(within(screen.getByRole('region', { name: 'Técnico asignado' })).getByRole('button', { name: 'Reasignar técnico' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reasignar técnico' });
    await within(dialog).findByText('Asignado actualmente');
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(lazy.loads).toBe(0);

    // Navegar a /technicians: se conserva la página y se anuncia la carga.
    const gate = deferred();
    lazy.gate = gate.promise;
    await user.click(navLink('Técnicos'));
    expect(await screen.findByText('Cargando la sección…')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: new RegExp(INCIDENT.title) })).toBeInTheDocument();
    gate.resolve();
    lazy.gate = null;
    expect(await h1('Técnicos')).toBeInTheDocument();
    expect(lazy.loads).toBe(1);

    await user.click(screen.getByRole('link', { name: 'Registrar técnico' }));
    await h1('Registrar técnico');
    await user.click(screen.getByRole('link', { name: 'Volver a técnicos' }));
    await user.click(await screen.findByRole('link', { name: ANA.name }));
    await h1(new RegExp(ANA.name));
    expect(screen.getByTestId('location')).toHaveTextContent(`/technicians/${ANA.id}`);
    expect(lazy.loads).toBe(1);
  });

  it('/technicians/new y /technicians/:id por URL cargan el formulario y el detalle', async () => {
    setup('/technicians/new');
    expect(await h1('Registrar técnico')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Nombre/)).toBeInTheDocument();
    setup(`/technicians/${ANA.id}`);
    expect(await h1(new RegExp(ANA.name))).toBeInTheDocument();
  });
});
