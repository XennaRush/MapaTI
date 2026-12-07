import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { createIncidentsBackend, storedIncident, technician } from '../../test/incidentsBackend.js';
import { createElementsBackend, deferred, element, jsonResponse, renderApp } from '../../test/utils.jsx';

const NAS = element({ id: '11111111-1111-4111-8111-111111111111', name: 'NAS-01', kind: 'storage' });
const OLD = element({ id: '22222222-2222-4222-8222-222222222222', name: 'SRV-LEGADO', kind: 'server', status: 'inactive' });
const ANA = technician();
const BETO = technician({ id: '7e000000-0000-4000-8000-000000000002', name: 'Beto Ruiz', active: false, email: 'beto@example.test' });

const inc = (n, overrides) => storedIncident({ id: `9a1b2c3d-0000-4000-8000-${String(n).padStart(12, '0')}`, elementId: NAS.id, ...overrides });
const BASE_INCIDENTS = [
  inc(1, { title: 'Caída del almacenamiento', severity: 'critical', status: 'in_progress', technicianId: ANA.id, reportedAt: '2026-12-06T09:00:00.000000000Z' }),
  inc(2, { title: 'Latencia alta en NAS', severity: 'medium', status: 'open', reportedAt: '2026-12-06T10:00:00.000000000Z' }),
  inc(3, { title: 'Disco degradado', severity: 'low', status: 'closed', elementId: OLD.id, technicianId: BETO.id, resolvedAt: '2026-12-06T11:00:00.000000000Z', reportedAt: '2026-12-06T08:00:00.000000000Z' }),
];

function setup(path, { incidents = BASE_INCIDENTS, technicians = [ANA, BETO], routes = {}, state, strict } = {}) {
  const elements = createElementsBackend([NAS, OLD]);
  const backend = createIncidentsBackend({ elements: elements.items, incidents, technicians });
  const route = (url, init) => (url.pathname.startsWith('/api/incidents') || url.pathname.startsWith('/api/technicians')
    ? backend.handler(url, init) : elements.handler(url, init));
  const user = userEvent.setup();
  const app = renderApp(path, { routes: { '*': route, ...routes }, state, strict });
  const requests = (method, pathname) => app.fetchMock.requests().filter((r) => r.method === method && (!pathname || r.url.pathname === pathname));
  return { ...app, backend, elements, user, requests };
}

const table = () => screen.findByRole('table');
const rowTitles = async () => within(await table()).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].querySelector('a').textContent);

describe('Inventario de incidentes (/incidents)', () => {
  it('lista con gravedad, estado, elemento, técnico y fechas, en una sola petición (sin N+1)', async () => {
    const { requests } = setup('/incidents');
    // Ruta de carga diferida: la página aparece cuando llega su módulo.
    expect(await screen.findByRole('heading', { level: 1, name: 'Incidentes' })).toBeInTheDocument();
    expect(await rowTitles()).toEqual(['Latencia alta en NAS', 'Caída del almacenamiento', 'Disco degradado']);
    const row = within(await table()).getByRole('link', { name: 'Caída del almacenamiento' }).closest('tr');
    expect(within(row).getByText('Crítica')).toBeInTheDocument();
    expect(within(row).getByText('En curso')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'NAS-01' })).toHaveAttribute('href', `/elements/${NAS.id}`);
    expect(within(row).getByText('Ana Pérez')).toBeInTheDocument();
    const closed = within(await table()).getByRole('link', { name: 'Disco degradado' }).closest('tr');
    // Técnico inactivo: sigue apareciendo como asignado, marcado como inactivo.
    expect(within(closed).getAllByRole('cell')[4]).toHaveTextContent('Beto Ruiz · Inactivo');
    expect(within(await table()).getByRole('link', { name: 'Latencia alta en NAS' }).closest('tr')).toHaveTextContent('Sin asignar');
    // Una sola consulta de incidentes; ningún detalle por fila ni consulta de técnicos.
    expect(requests('GET', '/api/incidents')).toHaveLength(1);
    expect(requests('GET').filter((r) => /^\/api\/(incidents|elements|technicians)\/.+/.test(r.url.pathname))).toHaveLength(0);
    expect(screen.queryByText(/@example\.test/)).not.toBeInTheDocument();
    expect(screen.getByText((_, node) => node?.tagName === 'P' && node.textContent === '3 incidentes registrados')).toBeInTheDocument();
  });

  it('búsqueda por título (con espera), filtros y orden en la URL y en la petición', async () => {
    const { user, requests } = setup('/incidents');
    await table();
    await user.type(screen.getByRole('searchbox', { name: 'Buscar por título' }), 'nas');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/incidents?search=nas'));
    expect(await rowTitles()).toEqual(['Latencia alta en NAS']);

    await user.clear(screen.getByRole('searchbox', { name: 'Buscar por título' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/incidents$/));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Estado' }), 'in_progress');
    expect(screen.getByTestId('location')).toHaveTextContent('/incidents?status=in_progress');
    await waitFor(async () => expect(await rowTitles()).toEqual(['Caída del almacenamiento']));

    await user.selectOptions(screen.getByRole('combobox', { name: 'Estado' }), '');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Gravedad' }), 'low');
    await waitFor(async () => expect(await rowTitles()).toEqual(['Disco degradado']));

    await user.selectOptions(screen.getByRole('combobox', { name: 'Gravedad' }), '');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Ordenar por' }), 'severity');
    expect(screen.getByRole('combobox', { name: 'Sentido' })).toHaveValue('desc');
    await waitFor(async () => expect(await rowTitles()).toEqual(['Caída del almacenamiento', 'Latencia alta en NAS', 'Disco degradado']));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sentido' }), 'asc');
    await waitFor(async () => expect(await rowTitles()).toEqual(['Disco degradado', 'Latencia alta en NAS', 'Caída del almacenamiento']));
    expect(screen.getByTestId('location')).toHaveTextContent('/incidents?sortBy=severity&sortOrder=asc');

    const last = requests('GET', '/api/incidents').at(-1).url.searchParams;
    expect(Object.fromEntries(last)).toEqual({ page: '1', limit: '20', sortBy: 'severity', sortOrder: 'asc' });
  });

  it('paginación del backend: conserva filtros al cambiar de página; página fuera de rango', async () => {
    const many = Array.from({ length: 12 }, (_, i) => inc(10 + i, { title: `Incidente ${String(i).padStart(2, '0')}`, severity: 'high', reportedAt: `2026-12-06T09:${String(i).padStart(2, '0')}:00.000000000Z` }));
    const { user, requests } = setup('/incidents?severity=high&limit=10', { incidents: many });
    await table();
    expect(screen.getByText('Mostrando 1–10 de 12')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Página siguiente' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/incidents?severity=high&limit=10&page=2');
    expect(await screen.findByText('Mostrando 11–12 de 12')).toBeInTheDocument();
    expect(Object.fromEntries(requests('GET', '/api/incidents').at(-1).url.searchParams)).toMatchObject({ page: '2', limit: '10', severity: 'high' });

    setup('/incidents?page=9');
    expect(await screen.findByText('Esta página no tiene resultados')).toBeInTheDocument();
  });

  it('vacío, sin coincidencias y parámetros no válidos (se descartan; nunca 400)', async () => {
    const { requests } = setup('/incidents?status=reabierto&sortBy=id&limit=1000&elementId=no-uuid', { incidents: [] });
    expect(await screen.findByText('Todavía no hay incidentes registrados')).toBeInTheDocument();
    expect(Object.fromEntries(requests('GET', '/api/incidents')[0].url.searchParams)).toEqual({ page: '1', limit: '20', sortBy: 'reportedAt', sortOrder: 'desc' });

    setup('/incidents?search=zzz');
    expect(await screen.findByText('Ningún incidente coincide con los filtros')).toBeInTheDocument();
  });

  it('error al cargar: mensaje y reintento', async () => {
    let fail = true;
    const { user } = setup('/incidents', {
      routes: { '/api/incidents': () => (fail ? jsonResponse(500, { status: 'error', message: 'interno' }) : jsonResponse(200, { status: 'ok', data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false } })) },
    });
    expect(await screen.findByText('No se pudieron cargar los incidentes')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('El servidor no pudo completar la operación.');
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Todavía no hay incidentes registrados')).toBeInTheDocument();
  });

  it('filtro por elemento (desde la ficha del elemento): nombre, quitar filtro y registrar con el elemento', async () => {
    const { user } = setup(`/elements/${NAS.id}`);
    await user.click(await screen.findByRole('link', { name: 'Ver los incidentes de este elemento' }));
    // La navegación termina cuando llega el módulo diferido de incidentes.
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`/incidents?elementId=${NAS.id}`));
    expect(await rowTitles()).toEqual(['Latencia alta en NAS', 'Caída del almacenamiento']);
    expect(await screen.findByText('NAS-01', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Registrar incidente' })).toHaveAttribute('href', `/incidents/new?elementId=${NAS.id}`);
    await user.click(screen.getByRole('button', { name: 'Quitar filtro de elemento' }));
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/incidents$/);
    await waitFor(async () => expect(await rowTitles()).toHaveLength(3));
  });
});

const titleField = () => screen.getByLabelText(/^Título/);
const severityField = () => screen.getByLabelText(/^Gravedad/);
const descriptionField = () => screen.getByLabelText(/^Descripción/);

describe('Registro de incidentes (/incidents/new)', () => {
  it('desde la ficha del elemento: preselecciona el elemento, no envía nada solo y registra', async () => {
    const { user, requests, backend } = setup(`/elements/${NAS.id}`);
    await user.click(await screen.findByRole('link', { name: 'Registrar incidente' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`/incidents/new?elementId=${NAS.id}`));
    expect(await screen.findByText('NAS-01', { selector: 'span' })).toBeInTheDocument();
    expect(requests('POST', '/api/incidents')).toHaveLength(0);
    expect(titleField()).toHaveFocus();

    await user.type(titleField(), '  Volumen sin espacio ');
    await user.selectOptions(severityField(), 'high');
    await user.click(screen.getByRole('button', { name: 'Registrar incidente' }));

    expect(await screen.findByText('«Volumen sin espacio» se ha registrado.')).toBeInTheDocument();
    // Cuerpo normalizado y aceptado por la validación real; sin id, estado, fechas ni técnico.
    expect(requests('POST', '/api/incidents').map((r) => r.body)).toEqual([{ title: 'Volumen sin espacio', severity: 'high', elementId: NAS.id }]);
    const created = backend.items[0];
    expect(created).toMatchObject({ status: 'open', elementId: NAS.id, technicianId: null });

    // Detalle desde la caché de la mutación (sin otra petición).
    await user.click(screen.getByRole('link', { name: 'Ver incidente' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Volumen sin espacio' })).toBeInTheDocument();
    expect(requests('GET', `/api/incidents/${created.id}`)).toHaveLength(0);
  });

  it('selector paginado (activos e inactivos), elemento inactivo con aviso que no bloquea, descripción opcional', async () => {
    const { user, requests } = setup('/incidents/new');
    const picker = await screen.findByRole('region', { name: 'Buscar el elemento' });
    // Búsqueda paginada por nombre, no el inventario completo.
    await waitFor(() => expect(requests('GET', '/api/elements')).not.toHaveLength(0));
    expect(Object.fromEntries(requests('GET', '/api/elements')[0].url.searchParams)).toEqual({ page: '1', limit: '20', sortBy: 'name', sortOrder: 'asc' });
    await user.click(await within(picker).findByRole('button', { name: `Seleccionar «SRV-LEGADO» (${OLD.id}) como elemento afectado` }));
    expect(screen.getByText('El elemento está inactivo')).toBeInTheDocument();
    expect(requests('GET', `/api/elements/${OLD.id}`)).toHaveLength(0); // servido desde el listado

    await user.type(titleField(), 'Disco con errores');
    await user.selectOptions(severityField(), 'low');
    await user.type(descriptionField(), ' SMART con sectores reasignados ');
    await user.click(screen.getByRole('button', { name: 'Registrar incidente' }));
    expect(await screen.findByText('«Disco con errores» se ha registrado.')).toBeInTheDocument();
    expect(requests('POST', '/api/incidents')[0].body).toEqual({ title: 'Disco con errores', severity: 'low', elementId: OLD.id, description: 'SMART con sectores reasignados' });

    // Registrar otro: formulario vacío, mismo elemento.
    await user.click(screen.getByRole('button', { name: 'Registrar otro' }));
    expect(titleField()).toHaveValue('');
    expect(screen.getByText('SRV-LEGADO', { selector: 'span' })).toBeInTheDocument();
  });

  it('obligatorios: título, gravedad y elemento; ninguna petición', async () => {
    const { user, requests } = setup('/incidents/new');
    await screen.findByRole('region', { name: 'Buscar el elemento' });
    await user.click(screen.getByRole('button', { name: 'Registrar incidente' }));
    expect(screen.getByText('El título es obligatorio.')).toBeInTheDocument();
    expect(screen.getByText('Selecciona la gravedad.')).toBeInTheDocument();
    expect(titleField()).toHaveFocus();
    await user.type(titleField(), 'Sin elemento');
    await user.selectOptions(severityField(), 'medium');
    await user.click(screen.getByRole('button', { name: 'Registrar incidente' }));
    expect(screen.getByText('Elige el elemento afectado')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '1. Elemento afectado' })).toHaveFocus();
    expect(requests('POST')).toHaveLength(0);
  });

  it('elementId no válido o inexistente: error y opción de elegir otro', async () => {
    const { user } = setup('/incidents/new?elementId=abc');
    expect(await screen.findByText('Identificador no válido')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Elegir otro elemento' }));
    expect(await screen.findByRole('region', { name: 'Buscar el elemento' })).toBeInTheDocument();

    setup('/incidents/new?elementId=33333333-3333-4333-8333-333333333333');
    expect(await screen.findByText('Elemento no encontrado')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Elegir otro elemento' }).length).toBeGreaterThan(0);
  });

  it.each([
    [400, 'Datos del incidente no válidos: title no puede estar vacío.', 'No se pudo registrar el incidente'],
    [404, 'El elemento no existe.', 'No se pudo registrar el incidente'],
    [503, 'El sistema está procesando demasiadas operaciones. Inténtelo nuevamente.', 'No se pudo registrar el incidente'],
  ])('error %i: mensaje del backend y valores conservados', async (status, message, title) => {
    const { user } = setup(`/incidents/new?elementId=${NAS.id}`, { routes: { 'POST /api/incidents': () => jsonResponse(status, { status: 'error', message }) } });
    await screen.findByText('NAS-01', { selector: 'span' });
    await user.type(titleField(), 'Caída');
    await user.selectOptions(severityField(), 'high');
    await user.click(screen.getByRole('button', { name: 'Registrar incidente' }));
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(titleField()).toHaveValue('Caída');
  });

  it('sin respuesta (red): resultado no confirmado, advierte del duplicado, no repite el POST y ofrece consultar', async () => {
    const { user, requests } = setup(`/incidents/new?elementId=${NAS.id}`, { routes: { 'POST /api/incidents': () => { throw new TypeError('Failed to fetch'); } } });
    await screen.findByText('NAS-01', { selector: 'span' });
    await user.type(titleField(), 'Caída');
    await user.selectOptions(severityField(), 'high');
    await user.click(screen.getByRole('button', { name: 'Registrar incidente' }));
    expect(await screen.findByText('No se pudo confirmar el registro del incidente')).toBeInTheDocument();
    expect(screen.getByText(/si el primer envío se aplicó y lo repites, habrá dos incidentes/)).toBeInTheDocument();
    expect(screen.queryByText('No se pudo registrar el incidente')).not.toBeInTheDocument();
    expect(requests('POST', '/api/incidents')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Consultar los incidentes de «NAS-01»' })).toHaveAttribute('href', `/incidents?elementId=${NAS.id}`);
    expect(titleField()).toHaveValue('Caída');
  });

  it('doble envío: una sola petición mientras la primera está en curso', async () => {
    const gate = deferred();
    const { user, requests, backend } = setup(`/incidents/new?elementId=${NAS.id}`, {
      routes: { 'POST /api/incidents': async (url, init) => { await gate.promise; return backend.handler(url, init); } },
    });
    await screen.findByText('NAS-01', { selector: 'span' });
    await user.type(titleField(), 'Caída');
    await user.selectOptions(severityField(), 'high');
    await user.click(screen.getByRole('button', { name: 'Registrar incidente' }));
    expect(screen.getByRole('button', { name: 'Registrando…' })).toBeDisabled();
    await user.keyboard('{Enter}');
    gate.resolve();
    expect(await screen.findByText('«Caída» se ha registrado.')).toBeInTheDocument();
    expect(requests('POST', '/api/incidents')).toHaveLength(1);
  });

  it('cambios sin guardar: confirmación al salir', async () => {
    const { user } = setup(`/incidents/new?elementId=${NAS.id}`);
    await screen.findByText('NAS-01', { selector: 'span' });
    await user.type(titleField(), 'Borrador');
    await user.click(screen.getByRole('link', { name: 'Volver a incidentes' }));
    const dialog = await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' });
    await user.click(within(dialog).getByRole('button', { name: 'Seguir editando' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/incidents/new');
    expect(titleField()).toHaveValue('Borrador');
  });

  it('el alta invalida el inventario', async () => {
    const { user, requests } = setup('/incidents');
    await table();
    await user.click(screen.getByRole('link', { name: 'Registrar incidente' }));
    const picker = await screen.findByRole('region', { name: 'Buscar el elemento' });
    await user.click(await within(picker).findByRole('button', { name: /Seleccionar «NAS-01»/ }));
    await user.type(titleField(), 'Nuevo');
    await user.selectOptions(severityField(), 'medium');
    await user.click(screen.getByRole('button', { name: 'Registrar incidente' }));
    await screen.findByText('«Nuevo» se ha registrado.');
    const before = requests('GET', '/api/incidents').length;
    await user.click(screen.getByRole('link', { name: 'Ir al inventario' }));
    await waitFor(() => expect(requests('GET', '/api/incidents').length).toBeGreaterThan(before));
    expect(await screen.findByRole('link', { name: 'Nuevo' })).toBeInTheDocument();
  });
});
