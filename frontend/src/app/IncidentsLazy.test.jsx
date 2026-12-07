import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { createIncidentsBackend, storedIncident, technician } from '../test/incidentsBackend.js';
import { createElementsBackend, deferred, element, renderApp } from '../test/utils.jsx';

/*
 * Carga diferida del módulo de incidentes. El módulo de entrada se sustituye
 * por uno que cuenta sus cargas y puede retenerse con una promesa (sin
 * temporizadores): la fábrica de vi.mock solo se ejecuta cuando alguien lo
 * importa, es decir, cuando el router ejecuta el `lazy` de una ruta de
 * incidentes. Los registros de módulos son propios de cada archivo de
 * pruebas, así que el primer test de este archivo parte sin el módulo cargado.
 */
const lazy = vi.hoisted(() => ({ loads: 0, gate: null }));
vi.mock('../features/incidents/IncidentsRoutes.js', async (importOriginal) => {
  lazy.loads += 1;
  if (lazy.gate) await lazy.gate;
  return importOriginal();
});

const NAS = element({ id: '11111111-1111-4111-8111-111111111111', name: 'NAS-01', kind: 'storage' });
const ANA = technician();
const INCIDENT = storedIncident({ id: '9a1b2c3d-0000-4000-8000-000000000001', title: 'Caída del almacenamiento', severity: 'critical', status: 'open', elementId: NAS.id, technicianId: ANA.id });

function setup(path) {
  const elements = createElementsBackend([NAS]);
  const backend = createIncidentsBackend({ elements: elements.items, incidents: [INCIDENT], technicians: [ANA] });
  const route = (url, init) => (url.pathname.startsWith('/api/incidents') || url.pathname.startsWith('/api/technicians')
    ? backend.handler(url, init) : elements.handler(url, init));
  const user = userEvent.setup();
  const app = renderApp(path, { routes: { '*': route } });
  const requests = (method, pathname) => app.fetchMock.requests().filter((r) => r.method === method && (!pathname || r.url.pathname === pathname));
  return { ...app, user, requests };
}

const nav = () => screen.getByRole('navigation', { name: 'Navegación principal' });
const navLink = (name) => within(nav()).getByRole('link', { name: new RegExp(`^${name}`) });
const location = () => screen.getByTestId('location');
const h1 = (name) => screen.findByRole('heading', { level: 1, name });

describe('Incidents UI con carga diferida', () => {
  it('Panel, Elementos y Análisis de impacto no la descargan; /incidents la descarga al navegar una sola vez para sus tres rutas', async () => {
    const { user } = setup('/');
    expect(await h1('Panel de MapaTI')).toBeInTheDocument();
    expect(lazy.loads).toBe(0);

    await user.click(navLink('Elementos'));
    expect(await screen.findByRole('link', { name: 'NAS-01' })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'NAS-01' }));
    expect(await h1(/NAS-01/)).toBeInTheDocument();
    expect(lazy.loads).toBe(0);

    await user.click(navLink('Análisis de impacto'));
    expect(await h1('Análisis de impacto')).toBeInTheDocument();
    expect(lazy.loads).toBe(0);

    // Navegar a /incidents: mientras llega el módulo se conserva la página
    // actual y se anuncia la carga; no hay pantalla en blanco.
    const gate = deferred();
    lazy.gate = gate.promise;
    await user.click(navLink('Incidentes'));
    expect(await screen.findByText('Cargando la sección…')).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('heading', { level: 1, name: 'Análisis de impacto' })).toBeInTheDocument();
    expect(location()).toHaveTextContent(/^\/impact$/);
    expect(lazy.loads).toBe(1);

    gate.resolve();
    lazy.gate = null;
    expect(await h1('Incidentes')).toBeInTheDocument();
    expect(location()).toHaveTextContent(/^\/incidents$/);
    expect(screen.queryByText('Cargando la sección…')).not.toBeInTheDocument();
    expect(screen.getByRole('main')).not.toHaveAttribute('aria-busy');
    expect(await screen.findByRole('link', { name: 'Caída del almacenamiento' })).toBeInTheDocument();

    // Entre sus propias rutas el módulo ya está cargado: ni otra descarga ni estado de carga.
    await user.click(screen.getByRole('link', { name: 'Registrar incidente' }));
    expect(await h1('Registrar incidente')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Volver a incidentes' }));
    await user.click(await screen.findByRole('link', { name: 'Caída del almacenamiento' }));
    expect(await h1(/Caída del almacenamiento/)).toBeInTheDocument();
    expect(location()).toHaveTextContent(`/incidents/${INCIDENT.id}`);
    expect(lazy.loads).toBe(1);

    // Volver a otra sección y regresar tampoco la descarga de nuevo.
    await user.click(navLink('Elementos'));
    await screen.findByRole('link', { name: 'NAS-01' });
    await user.click(navLink('Incidentes'));
    expect(await h1('Incidentes')).toBeInTheDocument();
    expect(lazy.loads).toBe(1);
  });

  it('/incidents/new por URL carga el formulario con el elemento preseleccionado', async () => {
    const { requests } = setup(`/incidents/new?elementId=${NAS.id}`);
    expect(await h1('Registrar incidente')).toBeInTheDocument();
    expect(await screen.findByText('NAS-01', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Título/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Gravedad/)).toBeInTheDocument();
    expect(requests('POST')).toHaveLength(0);
  });

  it('/incidents/:id por URL carga el detalle', async () => {
    setup(`/incidents/${INCIDENT.id}`);
    expect(await h1(/Caída del almacenamiento/)).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Elemento afectado' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Técnico asignado' })).toHaveTextContent('Ana Pérez');
  });

  it('usa los proveedores únicos de la aplicación: el mismo QueryClient y el mismo cliente HTTP', async () => {
    const { user, requests, queryClient, fetchMock } = setup(`/elements/${NAS.id}`);
    expect(await h1(/NAS-01/)).toBeInTheDocument();
    expect(requests('GET', `/api/elements/${NAS.id}`)).toHaveLength(1);

    await user.click(screen.getByRole('link', { name: 'Registrar incidente' }));
    expect(await h1('Registrar incidente')).toBeInTheDocument();
    expect(await screen.findByText('NAS-01', { selector: 'span' })).toBeInTheDocument();
    // El elemento sale de la caché que llenó Elementos: el módulo diferido no tiene otro QueryClient.
    expect(requests('GET', `/api/elements/${NAS.id}`)).toHaveLength(1);
    // La barra superior y el módulo comparten caché: el estado del backend se pidió una sola vez.
    expect(requests('GET', '/api/health')).toHaveLength(1);

    await user.click(screen.getByRole('link', { name: 'Volver a incidentes' }));
    await screen.findByRole('link', { name: 'Caída del almacenamiento' });
    // Las peticiones del módulo pasan por el cliente HTTP inyectado y quedan en la caché común.
    expect(fetchMock.urls().some((u) => u.pathname === '/api/incidents')).toBe(true);
    const lists = queryClient.getQueriesData({ queryKey: ['incidents', 'list'] });
    expect(lists).toHaveLength(1);
    expect(lists[0][1].items.map((i) => i.id)).toEqual([INCIDENT.id]);
  });
});

describe('Cambios sin guardar con carga diferida', () => {
  it('registro: el menú lateral pide confirmación, «Seguir editando» conserva lo escrito y salir navega', async () => {
    const { user } = setup(`/incidents/new?elementId=${NAS.id}`);
    await screen.findByText('NAS-01', { selector: 'span' });
    await user.type(screen.getByLabelText(/^Título/), 'Borrador');

    await user.click(navLink('Elementos'));
    const dialog = await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' });
    await user.click(within(dialog).getByRole('button', { name: 'Seguir editando' }));
    expect(location()).toHaveTextContent(`/incidents/new?elementId=${NAS.id}`);
    expect(screen.getByLabelText(/^Título/)).toHaveValue('Borrador');

    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    await user.click(navLink('Elementos'));
    await user.click(within(await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' })).getByRole('button', { name: 'Salir sin guardar' }));
    expect(await h1('Elementos')).toBeInTheDocument();
  });

  it('edición del detalle: navegar a otra ruta diferida (mapa) o del módulo se bloquea hasta confirmar', async () => {
    const { user } = setup(`/incidents/${INCIDENT.id}`);
    await h1(/Caída del almacenamiento/);
    await user.click(screen.getByRole('button', { name: 'Editar' }));
    const title = screen.getByRole('textbox', { name: /^Título/ });
    await user.clear(title);
    await user.type(title, 'Título cambiado');

    await user.click(screen.getByRole('link', { name: 'Volver a incidentes' }));
    await user.click(within(await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' })).getByRole('button', { name: 'Seguir editando' }));
    expect(location()).toHaveTextContent(`/incidents/${INCIDENT.id}`);
    expect(screen.getByRole('textbox', { name: /^Título/ })).toHaveValue('Título cambiado');

    await user.click(navLink('Relaciones'));
    expect(await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' })).toBeInTheDocument();
    expect(location()).toHaveTextContent(`/incidents/${INCIDENT.id}`);
  });

  it('un formulario de Elementos con cambios bloquea la navegación hacia Incidentes', async () => {
    const { user } = setup('/elements/new');
    await user.type(await screen.findByLabelText(/^Nombre/), 'Borrador');
    await user.click(navLink('Incidentes'));
    const dialog = await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' });
    expect(location()).toHaveTextContent(/^\/elements\/new$/);
    await user.click(within(dialog).getByRole('button', { name: 'Salir sin guardar' }));
    expect(await h1('Incidentes')).toBeInTheDocument();
    await waitFor(() => expect(location()).toHaveTextContent(/^\/incidents$/));
  });
});
