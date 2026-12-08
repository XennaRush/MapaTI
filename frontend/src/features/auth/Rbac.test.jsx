import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { createIncidentsBackend, storedIncident, technician } from '../../test/incidentsBackend.js';
import {
  createElementsBackend, createTestQueryClient, element, jsonResponse, listBody, renderApp, ROLE_PERMISSIONS, TEST_USERS,
} from '../../test/utils.jsx';
import { can, KNOWN_PERMISSIONS, PERMISSIONS } from './permissions.js';
import { getCurrentUser, SESSION_QUERY_KEY, watchSessionUser } from './session.js';

// Cytoscape sin lienzo (jsdom): solo por si alguna ruta carga el mapa.
vi.mock('cytoscape', async (importOriginal) => {
  const real = (await importOriginal()).default;
  return { default: (options) => real({ ...options, container: undefined, headless: true, styleEnabled: true }) };
});

const { admin: ADMIN, operator: OPERATOR, viewer: VIEWER } = TEST_USERS;
const NAS = element({ id: '11111111-1111-4111-8111-111111111111', name: 'NAS-01', kind: 'storage' });
const ANA = technician({ email: 'ana.privado@example.test' });
const INCIDENT_ID = '9a1b2c3d-0000-4000-8000-000000000001';

function appWith(path, session, { incident = {}, routes = {} } = {}) {
  const elements = createElementsBackend([NAS]);
  const backend = createIncidentsBackend({
    elements: elements.items,
    incidents: [storedIncident({ id: INCIDENT_ID, elementId: NAS.id, ...incident })],
    technicians: [ANA],
  });
  const route = (url, init) => (url.pathname.startsWith('/api/incidents') || url.pathname.startsWith('/api/technicians')
    ? backend.handler(url, init) : elements.handler(url, init));
  const app = renderApp(path, { session, routes: { '*': route, ...routes } });
  const paths = () => app.fetchMock.requests().map((r) => `${r.method} ${r.url.pathname}`);
  return { ...app, paths };
}

const sidebarLinks = () => within(screen.getByRole('navigation', { name: 'Navegación principal' }))
  .getAllByRole('link').map((l) => l.getAttribute('href'));

describe('can(): permisos desde la sesión', () => {
  it('usa solo la lista de permisos de /api/me; deniega por defecto', () => {
    expect(can(ADMIN, 'audit:read')).toBe(true);
    expect(can(OPERATOR, 'audit:read')).toBe(false);
    expect(can(VIEWER, 'elements:write')).toBe(false);
    expect(can(null, 'elements:read')).toBe(false);
    expect(can({ role: 'admin' }, 'elements:read')).toBe(false); // el rol solo no concede nada
    expect(can(ADMIN, 'elements:destroy')).toBe(false);
  });

  it('los ids del frontend son los del backend (matriz §3)', () => {
    expect([...KNOWN_PERMISSIONS].sort()).toEqual([...ROLE_PERMISSIONS.admin].sort());
    expect(PERMISSIONS.AUDIT_READ).toBe('audit:read');
  });

  it('GET /api/me: conserva los permisos; sin lista válida, respuesta inesperada', async () => {
    const client = (data) => ({ request: async () => ({ status: 'ok', data }) });
    const user = await getCurrentUser(client({ ...VIEWER, email: 'no@debe.llegar' }));
    expect(user).toEqual({ id: VIEWER.id, displayName: VIEWER.displayName, role: 'viewer', permissions: VIEWER.permissions });
    await expect(getCurrentUser(client({ id: 'x', displayName: 'X', role: 'admin' }))).rejects.toMatchObject({ kind: 'parse' });
    await expect(getCurrentUser(client({ id: 'x', displayName: 'X', role: 'admin', permissions: [1] }))).rejects.toMatchObject({ kind: 'parse' });
  });
});

describe('navegación por rol', () => {
  it('admin ve Auditoría; operator y viewer no', async () => {
    const { unmount } = renderApp('/', { session: ADMIN });
    expect(sidebarLinks()).toContain('/audit');
    unmount();
    for (const session of [OPERATOR, VIEWER]) {
      const r = renderApp('/', { session });
      expect(sidebarLinks()).toEqual(['/', '/elements', '/relationships', '/impact', '/incidents', '/technicians']);
      expect(screen.queryByRole('link', { name: /Auditoría/ })).not.toBeInTheDocument();
      r.unmount();
    }
  });

  it('viewer: el panel no consulta ni muestra la salud de Neo4j (system:health)', async () => {
    const { paths } = appWith('/', VIEWER);
    await screen.findByText('mapati-backend');
    expect(paths()).not.toContain('GET /api/health/neo4j');
    expect(screen.queryByRole('region', { name: 'Base de datos Neo4j' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Estado de conexión' })).queryByText('Neo4j')).not.toBeInTheDocument();
    // Accesos rápidos solo a lo que puede abrir.
    const quick = screen.getByRole('navigation', { name: 'Accesos rápidos' });
    expect(within(quick).queryByRole('link', { name: /Auditoría/ })).not.toBeInTheDocument();
  });

  it('operator sí ve la salud de Neo4j', async () => {
    const { paths } = appWith('/', OPERATOR);
    expect(await screen.findByText('Neo4j/5.27-aura')).toBeInTheDocument();
    expect(paths()).toContain('GET /api/health/neo4j');
  });
});

describe('acceso por URL: pantalla 403', () => {
  const cases = [
    [VIEWER, '/elements/new', 'POST /api/elements'],
    [VIEWER, '/incidents/new', 'POST /api/incidents'],
    [VIEWER, '/technicians/new', 'POST /api/technicians'],
    [OPERATOR, '/technicians/new', 'POST /api/technicians'],
    [VIEWER, '/audit', 'GET /api/audit-events'],
    [OPERATOR, '/audit', 'GET /api/audit-events'],
  ];
  for (const [session, path, call] of cases) {
    it(`${session.role} en ${path}: 403 sin montar la página ni pedir datos`, async () => {
      const { paths } = appWith(path, session);
      expect(await screen.findByRole('heading', { name: 'No tiene permiso para acceder a esta página' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Ir al panel' })).toHaveAttribute('href', '/');
      expect(paths()).not.toContain(call);
      expect(screen.getByTestId('location')).toHaveTextContent(path); // no redirige: la URL se conserva
    });
  }

  it('las páginas de lectura siguen disponibles para viewer', async () => {
    appWith('/elements', VIEWER);
    expect(await screen.findByText('NAS-01')).toBeInTheDocument();
    expect(screen.queryByText('No tiene permiso para acceder a esta página')).not.toBeInTheDocument();
  });

  it('un enlace de edición forzado (state.edit) no abre el formulario sin permiso', async () => {
    renderApp(`/elements/${NAS.id}`, {
      session: VIEWER,
      routes: { '*': createElementsBackend([NAS]).handler },
    });
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('NAS-01');
    expect(screen.queryByRole('region', { name: 'Editar elemento' })).not.toBeInTheDocument();
  });
});

describe('acciones ocultas por rol', () => {
  it('Elementos: viewer sin alta, sin columna de acciones ni gestión de relaciones; operator con todo', async () => {
    const v = appWith('/elements', VIEWER);
    await screen.findByText('NAS-01');
    expect(screen.queryByRole('link', { name: /Registrar elemento/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Acciones' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Desactivar/ })).not.toBeInTheDocument();
    v.unmount();

    const o = appWith('/elements', OPERATOR);
    await screen.findByText('NAS-01');
    expect(screen.getByRole('link', { name: /Registrar elemento/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Desactivar NAS-01' })).toBeInTheDocument();
    o.unmount();
  });

  it('detalle de elemento: viewer solo consulta (sin editar, desactivar, registrar incidente ni gestionar relaciones)', async () => {
    appWith(`/elements/${NAS.id}`, VIEWER);
    await screen.findByRole('heading', { level: 1 });
    const actions = screen.getByRole('group', { name: 'Acciones del elemento' });
    expect(within(actions).queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    expect(within(actions).queryByRole('button', { name: /Desactivar/ })).not.toBeInTheDocument();
    expect(within(actions).queryByRole('link', { name: /Registrar incidente/ })).not.toBeInTheDocument();
    expect(within(actions).getByRole('link', { name: /Analizar impacto/ })).toBeInTheDocument();
    await screen.findByText('No depende de ningún elemento.');
    expect(screen.queryByRole('button', { name: /Agregar/ })).not.toBeInTheDocument();
  });

  it('detalle de elemento: operator sí gestiona relaciones y ciclo de vida', async () => {
    appWith(`/elements/${NAS.id}`, OPERATOR);
    await screen.findByRole('heading', { level: 1 });
    const actions = screen.getByRole('group', { name: 'Acciones del elemento' });
    expect(within(actions).getByRole('button', { name: 'Editar' })).toBeInTheDocument();
    expect(within(actions).getByRole('button', { name: 'Desactivar' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Agregar dependencia/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Agregar conexión/ })).toBeInTheDocument();
  });

  it('incidente: viewer sin acciones; operator transiciones, edición y asignación pero no eliminar; admin elimina', async () => {
    const v = appWith(`/incidents/${INCIDENT_ID}`, VIEWER);
    await screen.findByRole('heading', { level: 1 });
    const group = () => screen.getByRole('group', { name: 'Acciones del incidente' });
    expect(within(group()).queryByRole('button', { name: /Iniciar|Editar|Eliminar/ })).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Técnico asignado' })).queryByRole('button')).not.toBeInTheDocument();
    v.unmount();

    const o = appWith(`/incidents/${INCIDENT_ID}`, OPERATOR);
    await screen.findByRole('heading', { level: 1 });
    expect(within(group()).getByRole('button', { name: 'Editar' })).toBeInTheDocument();
    expect(within(group()).queryByRole('button', { name: /Eliminar/ })).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Técnico asignado' })).getByRole('button', { name: 'Asignar técnico' })).toBeInTheDocument();
    o.unmount();

    appWith(`/incidents/${INCIDENT_ID}`, ADMIN);
    await screen.findByRole('heading', { level: 1 });
    expect(within(group()).getByRole('button', { name: /Eliminar/ })).toBeInTheDocument();
  });

  it('técnicos: viewer sin email ni acciones; operator ve email sin acciones; admin todo', async () => {
    const viewerBackend = (url, init) => {
      if (url.pathname === '/api/technicians') {
        const { email, ...withoutEmail } = ANA; // el backend no envía email a viewer
        return jsonResponse(200, listBody([withoutEmail]));
      }
      return jsonResponse(404, { status: 'error', message: 'Recurso no encontrado.' });
    };
    const v = renderApp('/technicians', { session: VIEWER, routes: { '*': viewerBackend } });
    await screen.findByText(ANA.name);
    expect(screen.queryByRole('columnheader', { name: 'Email' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Acciones' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Registrar técnico/ })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/@/);
    v.unmount();

    const o = appWith('/technicians', OPERATOR);
    await screen.findByText(ANA.name);
    expect(screen.getByRole('columnheader', { name: 'Email' })).toBeInTheDocument();
    expect(screen.getByText('ana.privado@example.test')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Acciones' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Registrar técnico/ })).not.toBeInTheDocument();
    o.unmount();

    appWith('/technicians', ADMIN);
    await screen.findByText(ANA.name);
    expect(screen.getByRole('link', { name: /Registrar técnico/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Acciones' })).toBeInTheDocument();
  });

  it('detalle de técnico para viewer: sin fila Email ni botones', async () => {
    const { email, ...withoutEmail } = ANA;
    renderApp(`/technicians/${ANA.id}`, {
      session: VIEWER,
      routes: { [`/api/technicians/${ANA.id}`]: () => jsonResponse(200, { status: 'ok', data: withoutEmail }) },
    });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByText('Email')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    expect(email).toBe('ana.privado@example.test');
  });
});

describe('caché y cambio de usuario', () => {
  it('si la sesión pasa a otro usuario, los datos del anterior se eliminan de la caché', () => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(SESSION_QUERY_KEY, ADMIN);
    const stop = watchSessionUser(queryClient);
    queryClient.setQueryData(['elements', 'list', {}], { items: [NAS] });
    queryClient.setQueryData(['audit', 'list', {}], { items: [] });
    queryClient.setQueryData(SESSION_QUERY_KEY, { ...ADMIN }); // mismo usuario: se conserva
    expect(queryClient.getQueryData(['elements', 'list', {}])).toBeDefined();
    queryClient.setQueryData(SESSION_QUERY_KEY, VIEWER);
    expect(queryClient.getQueryData(['elements', 'list', {}])).toBeUndefined();
    expect(queryClient.getQueryData(['audit', 'list', {}])).toBeUndefined();
    expect(queryClient.getQueryData(SESSION_QUERY_KEY)).toEqual(VIEWER);
    stop();
  });

  it('al cerrar la sesión (null) también se eliminan; el siguiente usuario empieza sin datos', () => {
    const queryClient = createTestQueryClient();
    const stop = watchSessionUser(queryClient);
    queryClient.setQueryData(SESSION_QUERY_KEY, OPERATOR);
    queryClient.setQueryData(['technicians', 'list', {}], { items: [ANA] });
    queryClient.setQueryData(SESSION_QUERY_KEY, null);
    expect(queryClient.getQueryData(['technicians', 'list', {}])).toBeUndefined();
    stop();
  });

  it('un 403 del backend vuelve a pedir /api/me y la interfaz aplica el rol actual', async () => {
    const user = userEvent.setup();
    let me = OPERATOR;
    const elements = createElementsBackend([NAS]);
    const { fetchMock } = renderApp('/elements', {
      session: 'fetch',
      routes: {
        '/api/me': () => jsonResponse(200, { status: 'ok', data: me }),
        [`POST /api/elements/${NAS.id}/deactivate`]: () => jsonResponse(403, { status: 'error', code: 'FORBIDDEN', message: 'No tiene permiso para realizar esta operación.' }),
        '*': elements.handler,
      },
    });
    await screen.findByText('NAS-01');
    const meCalls = () => fetchMock.requests().filter((r) => r.url.pathname === '/api/me').length;
    expect(meCalls()).toBe(1);
    // El rol cambia en el backend (operator -> viewer) mientras la página está abierta.
    me = VIEWER;
    await user.click(screen.getByRole('button', { name: 'Desactivar NAS-01' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Desactivar' }));
    expect(await screen.findByText('No tiene permiso para realizar esta operación.', {}, { timeout: 3000 })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('columnheader', { name: 'Acciones' })).not.toBeInTheDocument());
    expect(meCalls()).toBe(2);
    expect(screen.getByText('NAS-01')).toBeInTheDocument(); // mismo usuario: sus datos de lectura se conservan
  });
});
