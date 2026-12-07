import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { TECHNICIAN_MESSAGES as TM } from '../../../../backend/src/services/technician.service.js';
import { validateCreateTechnicianInput, validateListTechniciansQuery, validateUpdateTechnicianInput } from '../../../../backend/src/validation/technician.validation.js';
import { createIncidentsBackend, storedIncident, technician } from '../../test/incidentsBackend.js';
import { createElementsBackend, deferred, element, renderApp } from '../../test/utils.jsx';

/*
 * Administración de técnicos (/technicians, /technicians/new, /technicians/:id)
 * con el backend simulado de pruebas, que aplica la validación REAL del
 * backend y comparte estado con los incidentes (ASSIGNED_TO).
 */

const NAS = element({ id: '11111111-1111-4111-8111-111111111111', name: 'NAS-01', kind: 'storage' });
const ANA = technician();
const ANA2 = technician({ id: '7e000000-0000-4000-8000-000000000009', name: 'Ana Pérez', specialty: undefined, email: undefined });
const BETO = technician({ id: '7e000000-0000-4000-8000-000000000002', name: 'Beto Ruiz', specialty: undefined, email: 'beto@example.test' });
const CARLA = technician({ id: '7e000000-0000-4000-8000-000000000003', name: 'Carla Díaz', active: false, email: 'carla@example.test' });
const INCIDENT_ID = '9a1b2c3d-0000-4000-8000-000000000001';

function setup(path, { technicians = [ANA, BETO, CARLA], incidents = [], routes = {}, strict } = {}) {
  const elements = createElementsBackend([NAS]);
  const backend = createIncidentsBackend({ elements: elements.items, incidents, technicians });
  const route = (url, init) => (url.pathname.startsWith('/api/incidents') || url.pathname.startsWith('/api/technicians')
    ? backend.handler(url, init) : elements.handler(url, init));
  const user = userEvent.setup();
  const app = renderApp(path, { routes: { '*': route, ...routes }, strict });
  const requests = (method, pathname) => app.fetchMock.requests().filter((r) => r.method === method && (!pathname || r.url.pathname === pathname));
  const tech = (id) => backend.techs.find((t) => t.id === id);
  return { ...app, backend, user, requests, tech };
}

const h1 = (name) => screen.findByRole('heading', { level: 1, name });
const table = () => screen.findByRole('table');
const rows = async () => within(await table()).getAllByRole('row').slice(1);
const names = async () => (await rows()).map((r) => within(r).getAllByRole('cell')[0].querySelector('a').textContent);
const location = () => screen.getByTestId('location');
const listParams = (requests) => requests('GET', '/api/technicians').map((r) => Object.fromEntries(r.url.searchParams));
const nameField = () => screen.getByLabelText(/^Nombre/);
const specialtyField = () => screen.getByLabelText(/^Especialidad/);
const emailField = () => screen.getByLabelText(/^Email/);
const dataRegion = () => screen.getByRole('region', { name: 'Datos del técnico' });

describe('Listado (/technicians)', () => {
  it('columnas, nombres repetidos distinguidos por UUID, email opcional y estado; una sola petición válida', async () => {
    const { requests } = setup('/technicians', { technicians: [ANA, ANA2, BETO, CARLA] });
    expect(await h1('Técnicos')).toBeInTheDocument();
    expect(await names()).toEqual(['Ana Pérez', 'Ana Pérez', 'Beto Ruiz', 'Carla Díaz']);
    const [ana, ana2, beto, carla] = await rows();
    expect(ana).toHaveTextContent(ANA.id);
    expect(ana2).toHaveTextContent(ANA2.id);
    expect(ana).toHaveTextContent('ana.perez@example.test');
    expect(within(ana2).getAllByText('—')).toHaveLength(2); // sin especialidad ni email
    expect(within(beto).getByText('Activo')).toBeInTheDocument();
    expect(within(carla).getByText('Inactivo')).toBeInTheDocument();
    expect(within(carla).getByRole('button', { name: `Reactivar Carla Díaz (${CARLA.id})` })).toBeInTheDocument();
    expect(screen.getByText(/técnicos registrados/)).toHaveTextContent('4 técnicos registrados');
    const params = listParams(requests);
    expect(params).toHaveLength(1);
    expect(() => validateListTechniciansQuery(params[0])).not.toThrow();
  });

  it('filtros Todos / Activos / Inactivos, búsqueda solo por nombre y orden, en la URL y en la petición', async () => {
    const { user, requests } = setup('/technicians');
    await table();
    const status = screen.getByLabelText('Estado');
    await user.selectOptions(status, 'true');
    await waitFor(async () => expect(await names()).toEqual(['Ana Pérez', 'Beto Ruiz']));
    expect(location()).toHaveTextContent('/technicians?active=true');
    await user.selectOptions(status, 'false');
    await waitFor(async () => expect(await names()).toEqual(['Carla Díaz']));
    await user.selectOptions(status, '');
    await waitFor(async () => expect(await names()).toHaveLength(3));

    await user.type(screen.getByLabelText('Buscar por nombre'), 'beto');
    await waitFor(() => expect(location()).toHaveTextContent('/technicians?search=beto'));
    await waitFor(async () => expect(await names()).toEqual(['Beto Ruiz']));
    await user.clear(screen.getByLabelText('Buscar por nombre'));
    await user.type(screen.getByLabelText('Buscar por nombre'), 'example.test'); // parte del email: no se busca por email
    expect(await screen.findByText('Ningún técnico coincide con los filtros')).toBeInTheDocument();
    await user.click(within(screen.getByRole('search')).getByRole('button', { name: 'Limpiar filtros' }));
    await waitFor(() => expect(location()).toHaveTextContent(/^\/technicians$/));

    await user.selectOptions(screen.getByLabelText('Orden por nombre'), 'desc');
    await waitFor(async () => expect(await names()).toEqual(['Carla Díaz', 'Beto Ruiz', 'Ana Pérez']));
    expect(location()).toHaveTextContent('/technicians?sortOrder=desc');
    for (const p of listParams(requests)) {
      expect(() => validateListTechniciansQuery(p)).not.toThrow();
      expect(Object.keys(p)).not.toContain('email');
    }
  });

  it('paginación del backend: conserva filtros; página fuera de rango; vacío; parámetros no válidos', async () => {
    const many = Array.from({ length: 12 }, (_, i) => technician({ id: `7e000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, name: `Técnico ${String(i).padStart(2, '0')}`, email: undefined }));
    const { user, requests } = setup('/technicians?active=true&limit=10', { technicians: many });
    expect(await names()).toHaveLength(10);
    await user.click(screen.getByRole('button', { name: /siguiente/i }));
    await waitFor(async () => expect(await names()).toEqual(['Técnico 10', 'Técnico 11']));
    expect(location()).toHaveTextContent('/technicians?active=true&limit=10&page=2');
    expect(listParams(requests).at(-1)).toMatchObject({ active: 'true', limit: '10', page: '2' });

    setup('/technicians?page=9', { technicians: many });
    expect(await screen.findByText('Esta página no tiene resultados')).toBeInTheDocument();
  });

  it('sin técnicos: estado vacío con «Registrar técnico»; parámetros no válidos se descartan (nunca 400)', async () => {
    const { requests } = setup('/technicians?active=yes&limit=500&sortOrder=up', { technicians: [] });
    expect(await screen.findByText('Todavía no hay técnicos registrados')).toBeInTheDocument();
    expect(listParams(requests)[0]).toEqual({ page: '1', limit: '20', sortBy: 'name', sortOrder: 'asc' });
  });

  it('error al cargar: mensaje propio (500) y reintento', async () => {
    const { user, requests } = setup('/technicians', {
      routes: { '/api/technicians': () => new Response(JSON.stringify({ status: 'error', message: 'Detalle interno' }), { status: 500, headers: { 'Content-Type': 'application/json' } }) },
    });
    expect(await screen.findByText('No se pudieron cargar los datos', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByText('Detalle interno')).not.toBeInTheDocument();
    const before = requests('GET', '/api/technicians').length;
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    await waitFor(() => expect(requests('GET', '/api/technicians').length).toBeGreaterThan(before));
  });

  it('desactivar desde la fila: confirmación, una sola petición y estado actualizado', async () => {
    const { user, requests } = setup('/technicians');
    await table();
    await user.click(screen.getByRole('button', { name: `Desactivar Beto Ruiz (${BETO.id})` }));
    const dialog = await screen.findByRole('alertdialog', { name: '¿Desactivar el técnico?' });
    await user.click(within(dialog).getByRole('button', { name: 'Desactivar' }));
    expect(await screen.findByText('«Beto Ruiz» se ha desactivado.')).toBeInTheDocument();
    expect(requests('POST', `/api/technicians/${BETO.id}/deactivate`)).toHaveLength(1);
    await waitFor(async () => expect(within((await rows())[1]).getByText('Inactivo')).toBeInTheDocument());
  });
});

describe('Registro (/technicians/new)', () => {
  const open = async (user) => {
    await user.click(await screen.findByRole('link', { name: 'Registrar técnico' }));
    return h1('Registrar técnico');
  };

  it('correcto: email normalizado, confirmación, ver detalle y listado actualizado', async () => {
    const { user, requests } = setup('/technicians');
    await table();
    await open(user);
    await user.type(nameField(), '  Eva Gómez ');
    await user.type(specialtyField(), 'Redes');
    await user.type(emailField(), ' Eva.Gomez@Example.COM ');
    await user.click(screen.getByRole('button', { name: 'Registrar técnico' }));
    expect(await screen.findByText('«Eva Gómez» se ha registrado.')).toBeInTheDocument();
    const [post] = requests('POST', '/api/technicians');
    expect(post.body).toEqual({ name: 'Eva Gómez', specialty: 'Redes', email: 'eva.gomez@example.com' });
    expect(validateCreateTechnicianInput(post.body).optional.email).toBe('eva.gomez@example.com');
    expect(post.body).not.toHaveProperty('active');

    const getsBefore = requests('GET').length;
    await user.click(screen.getByRole('link', { name: 'Ver detalle' }));
    expect(await h1(/Eva Gómez/)).toBeInTheDocument();
    expect(requests('GET').length).toBe(getsBefore); // el detalle sale de la caché
    await user.click(screen.getByRole('link', { name: 'Volver a técnicos' }));
    await waitFor(async () => expect(await names()).toContain('Eva Gómez'));
  });

  it('especialidad y email opcionales; «Registrar otro» vacía el formulario', async () => {
    const { user, requests } = setup('/technicians/new');
    await h1('Registrar técnico');
    await user.type(nameField(), 'Dani');
    await user.click(screen.getByRole('button', { name: 'Registrar técnico' }));
    await screen.findByText('«Dani» se ha registrado.');
    expect(requests('POST', '/api/technicians')[0].body).toEqual({ name: 'Dani' });
    await user.click(screen.getByRole('button', { name: 'Registrar otro' }));
    expect(nameField()).toHaveValue('');
  });

  it('validación previa: nombre obligatorio y email con formato; ninguna petición', async () => {
    const { user, requests } = setup('/technicians/new');
    await h1('Registrar técnico');
    await user.type(emailField(), 'no-es-un-email');
    await user.click(screen.getByRole('button', { name: 'Registrar técnico' }));
    expect(screen.getByText('El nombre es obligatorio.')).toBeInTheDocument();
    expect(screen.getByText(/Escribe un email válido/)).toBeInTheDocument();
    expect(nameField()).toHaveFocus();
    expect(nameField()).toHaveAttribute('aria-invalid', 'true');
    expect(requests('POST')).toHaveLength(0);
  });

  it('email duplicado (409): mensaje en el campo, foco en Email y datos conservados para corregir', async () => {
    const { user, requests } = setup('/technicians/new');
    await h1('Registrar técnico');
    await user.type(nameField(), 'Otra Ana');
    await user.type(emailField(), 'ANA.PEREZ@example.test');
    await user.click(screen.getByRole('button', { name: 'Registrar técnico' }));
    expect(await screen.findByText('No se pudo registrar el técnico')).toBeInTheDocument();
    await waitFor(() => expect(emailField()).toHaveFocus());
    expect(emailField()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getAllByText(TM.EMAIL_IN_USE).length).toBeGreaterThanOrEqual(2);
    expect(nameField()).toHaveValue('Otra Ana');
    await user.clear(emailField());
    await user.type(emailField(), 'otra.ana@example.test');
    await user.click(screen.getByRole('button', { name: 'Registrar técnico' }));
    expect(await screen.findByText('«Otra Ana» se ha registrado.')).toBeInTheDocument();
    expect(requests('POST', '/api/technicians')).toHaveLength(2);
  });

  it('sin respuesta: no confirmado, advierte del duplicado, no repite el POST y ofrece buscarlo', async () => {
    const { user, requests } = setup('/technicians/new', { routes: { 'POST /api/technicians': () => { throw new TypeError('Failed to fetch'); } } });
    await h1('Registrar técnico');
    await user.type(nameField(), 'Eva');
    await user.click(screen.getByRole('button', { name: 'Registrar técnico' }));
    expect(await screen.findByText('No se pudo confirmar el registro del técnico')).toBeInTheDocument();
    expect(screen.getByText(/podría crear un técnico duplicado/)).toBeInTheDocument();
    expect(screen.queryByText(/se ha registrado/)).not.toBeInTheDocument();
    expect(requests('POST', '/api/technicians')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Buscar «Eva» en el listado' })).toHaveAttribute('href', '/technicians?search=Eva');
    expect(nameField()).toHaveValue('Eva');
  });

  it('doble envío: una sola petición mientras la primera está en curso', async () => {
    const gate = deferred();
    const { user, requests, backend } = setup('/technicians/new', {
      routes: { 'POST /api/technicians': async (url, init) => { await gate.promise; return backend.handler(url, init); } },
    });
    await h1('Registrar técnico');
    await user.type(nameField(), 'Eva');
    await user.click(screen.getByRole('button', { name: 'Registrar técnico' }));
    expect(screen.getByRole('button', { name: 'Registrando…' })).toBeDisabled();
    await user.keyboard('{Enter}');
    gate.resolve();
    expect(await screen.findByText('«Eva» se ha registrado.')).toBeInTheDocument();
    expect(requests('POST', '/api/technicians')).toHaveLength(1);
  });
});

describe('Detalle y edición (/technicians/:id)', () => {
  const startEdit = async (id = ANA.id, options = {}) => {
    const ctx = setup(`/technicians/${id}`, options);
    await h1(/./);
    await ctx.user.click(screen.getByRole('button', { name: 'Editar' }));
    return ctx;
  };

  it('datos, estado, UUID y sin fechas inventadas; sin eliminación', async () => {
    setup(`/technicians/${ANA.id}`);
    expect(await h1(/Ana Pérez/)).toBeInTheDocument();
    const region = dataRegion();
    expect(region).toHaveTextContent('Almacenamiento');
    expect(region).toHaveTextContent('ana.perez@example.test');
    expect(region).toHaveTextContent(ANA.id);
    expect(region).toHaveTextContent('no registra fechas');
    expect(screen.queryByRole('button', { name: /Eliminar/ })).not.toBeInTheDocument();
  });

  it('nombre, especialidad y email (combinado): PATCH solo con los cambios, aceptado por el backend', async () => {
    const { user, requests } = await startEdit();
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled();
    await user.clear(nameField());
    await user.type(nameField(), 'Ana P. Ruiz');
    await user.clear(emailField());
    await user.type(emailField(), 'ANA.RUIZ@Example.test');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('Cambios guardados.')).toBeInTheDocument();
    const [patch] = requests('PATCH');
    expect(patch.body).toEqual({ name: 'Ana P. Ruiz', email: 'ana.ruiz@example.test' });
    expect(validateUpdateTechnicianInput(patch.body)).toEqual(patch.body);
    expect(dataRegion()).toHaveTextContent('ana.ruiz@example.test');
    expect(await h1(/Ana P\. Ruiz/)).toBeInTheDocument();
  });

  it('solo especialidad; vaciar opcionales envía null y los elimina', async () => {
    const { user, requests, tech } = await startEdit();
    await user.clear(specialtyField());
    await user.clear(emailField());
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await screen.findByText('Cambios guardados.');
    expect(requests('PATCH')[0].body).toEqual({ specialty: null, email: null });
    expect(tech(ANA.id)).not.toHaveProperty('email');
    expect(tech(ANA.id)).not.toHaveProperty('specialty');
    expect(within(dataRegion()).getAllByText('—')).toHaveLength(2);
  });

  it('cambiar solo mayúsculas del email no es un cambio; cancelar sin cambios no pregunta', async () => {
    const { user, requests } = await startEdit();
    await user.clear(emailField());
    await user.type(emailField(), 'ANA.PEREZ@EXAMPLE.TEST');
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(requests('PATCH')).toHaveLength(0);
  });

  it('cambios sin guardar: cancelar y navegar piden confirmación; lo escrito se conserva', async () => {
    const { user } = await startEdit();
    await user.type(specialtyField(), ' y redes');
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    await user.click(within(await screen.findByRole('alertdialog', { name: '¿Descartar los cambios?' })).getByRole('button', { name: 'Seguir editando' }));
    await user.click(screen.getByRole('link', { name: 'Volver a técnicos' }));
    await user.click(within(await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' })).getByRole('button', { name: 'Seguir editando' }));
    expect(location()).toHaveTextContent(`/technicians/${ANA.id}`);
    expect(specialtyField()).toHaveValue('Almacenamiento y redes');
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
  });

  it('conflicto de email (409): el formulario sigue abierto con lo escrito y el error en el campo', async () => {
    const { user, tech } = await startEdit(BETO.id);
    await user.clear(nameField());
    await user.type(nameField(), 'Beto R.');
    await user.clear(emailField());
    await user.type(emailField(), 'ana.perez@example.test');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('No se pudieron guardar los cambios')).toBeInTheDocument();
    await waitFor(() => expect(emailField()).toHaveFocus());
    expect(nameField()).toHaveValue('Beto R.');
    expect(tech(BETO.id).email).toBe('beto@example.test');
    await user.clear(emailField());
    await user.type(emailField(), 'beto.r@example.test');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('Cambios guardados.')).toBeInTheDocument();
  });

  it('técnico inactivo: se puede editar y sigue inactivo', async () => {
    const { user, tech } = await startEdit(CARLA.id);
    expect(screen.getByText('El técnico está inactivo. Editarlo no cambia su estado.')).toBeInTheDocument();
    await user.clear(specialtyField());
    await user.type(specialtyField(), 'Bases de datos');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await screen.findByText('Cambios guardados.');
    expect(tech(CARLA.id)).toMatchObject({ specialty: 'Bases de datos', active: false });
    expect(within(dataRegion()).getAllByText('Inactivo')[0]).toBeInTheDocument();
  });

  it('edición sin respuesta: no confirmada, formulario conservado y sin reintento', async () => {
    const { user, requests } = await startEdit(ANA.id, { routes: { [`PATCH /api/technicians/${ANA.id}`]: () => { throw new TypeError('Failed to fetch'); } } });
    await user.type(specialtyField(), ' y redes');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('No se pudo confirmar si los cambios se guardaron')).toBeInTheDocument();
    expect(screen.getByText(/pueden no reflejar todavía estos cambios/)).toBeInTheDocument();
    expect(requests('PATCH')).toHaveLength(1);
    expect(specialtyField()).toHaveValue('Almacenamiento y redes');
  });

  it('UUID no válido e inexistente', async () => {
    setup('/technicians/abc');
    expect(await screen.findByText('Identificador no válido')).toBeInTheDocument();
    setup('/technicians/7e000000-0000-4000-8000-0000000000ff');
    expect(await screen.findByText('Técnico no encontrado')).toBeInTheDocument();
  });

  it('StrictMode: una sola lectura efectiva del detalle', async () => {
    const { fetchMock } = setup(`/technicians/${ANA.id}`, { strict: true });
    await h1(/Ana Pérez/);
    const reads = fetchMock.mock.calls.filter(([u, init]) => new URL(u).pathname === `/api/technicians/${ANA.id}` && !init?.signal?.aborted);
    expect(reads).toHaveLength(1);
  });
});

describe('Ciclo de vida', () => {
  it('desactivar: confirma, advierte que se conservan las asignaciones y las conserva', async () => {
    const incident = storedIncident({ id: INCIDENT_ID, elementId: NAS.id, technicianId: ANA.id, status: 'in_progress' });
    const { user, requests, backend } = setup(`/technicians/${ANA.id}`, { incidents: [incident] });
    await h1(/Ana Pérez/);
    await user.click(screen.getByRole('button', { name: 'Desactivar' }));
    const dialog = await screen.findByRole('alertdialog', { name: '¿Desactivar el técnico?' });
    expect(dialog).toHaveTextContent('Sus asignaciones actuales a incidentes se conservan');
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(requests('POST')).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Desactivar' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Desactivar' }));
    expect(await screen.findByText('«Ana Pérez» se ha desactivado.')).toBeInTheDocument();
    expect(within(dataRegion()).getAllByText('Inactivo')[0]).toBeInTheDocument();
    expect(requests('POST', `/api/technicians/${ANA.id}/deactivate`)).toHaveLength(1);
    expect(backend.items[0].technicianId).toBe(ANA.id);

    // El incidente sigue mostrándolo como asignado, inactivo y sin email.
    await user.click(screen.getByRole('link', { name: 'Ir a los incidentes' }));
    await user.click(await screen.findByRole('link', { name: 'Caída del almacenamiento' }));
    const region = await screen.findByRole('region', { name: 'Técnico asignado' });
    expect(region).toHaveTextContent('Ana Pérez');
    expect(within(region).getByText('Inactivo')).toBeInTheDocument();
    expect(screen.queryByText(/@example\.test/)).not.toBeInTheDocument();
  });

  it('reactivar: sin confirmación adicional; 409 si otro usuario ya lo cambió (relectura)', async () => {
    const { user, requests, tech } = setup(`/technicians/${CARLA.id}`);
    await h1(/Carla Díaz/);
    await user.click(screen.getByRole('button', { name: 'Reactivar' }));
    expect(await screen.findByText('«Carla Díaz» se ha reactivado.')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(requests('POST', `/api/technicians/${CARLA.id}/reactivate`)).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Desactivar' }));
    tech(CARLA.id).active = false; // otro usuario la desactiva antes de confirmar
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Desactivar' }));
    expect(await screen.findByText('No se pudo desactivar a «Carla Díaz».')).toBeInTheDocument();
    expect(screen.getByText(TM.ALREADY_INACTIVE)).toBeInTheDocument();
    expect(screen.getByText('Se ha vuelto a consultar el estado actual del técnico.')).toBeInTheDocument();
    await waitFor(() => expect(within(dataRegion()).getAllByText('Inactivo')[0]).toBeInTheDocument());
  });

  it('desactivación sin respuesta: no confirmada, relectura provisional, sin reintento', async () => {
    const { user, requests } = setup(`/technicians/${ANA.id}`, { routes: { [`POST /api/technicians/${ANA.id}/deactivate`]: () => { throw new TypeError('Failed to fetch'); } } });
    await h1(/Ana Pérez/);
    await user.click(screen.getByRole('button', { name: 'Desactivar' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Desactivar' }));
    expect(await screen.findByText('No se pudo confirmar la desactivación de «Ana Pérez».')).toBeInTheDocument();
    expect(screen.getByText(/pueden no reflejar todavía esta operación/)).toBeInTheDocument();
    expect(requests('POST')).toHaveLength(1);
  });
});

describe('Integración con Incidentes', () => {
  const incident = storedIncident({ id: INCIDENT_ID, elementId: NAS.id, status: 'open' });

  it('desactivar un técnico refresca el selector de asignación (misma caché): deja de ofrecerse', async () => {
    const { user, requests, queryClient } = setup(`/incidents/${INCIDENT_ID}`, { incidents: [incident] });
    await h1(/Caída del almacenamiento/);
    const section = screen.getByRole('region', { name: 'Técnico asignado' });
    await user.click(within(section).getByRole('button', { name: 'Asignar técnico' }));
    let dialog = await screen.findByRole('dialog', { name: 'Asignar técnico' });
    expect(await within(dialog).findByRole('button', { name: /Elegir a «Beto Ruiz»/ })).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('@'); // el selector no recibe el email
    // La caché del selector es la de técnicos, con el email solo en los datos de la administración.
    expect(queryClient.getQueriesData({ queryKey: ['technicians', 'list'] })).toHaveLength(1);
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    // Administración: desactivar a Beto.
    await user.click(within(screen.getByRole('navigation', { name: 'Navegación principal' })).getByRole('link', { name: /^Técnicos/ }));
    await user.click(await screen.findByRole('button', { name: `Desactivar Beto Ruiz (${BETO.id})` }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Desactivar' }));
    await screen.findByText('«Beto Ruiz» se ha desactivado.');

    // Volver al incidente: el selector consulta de nuevo y solo ofrece activos.
    const before = requests('GET', '/api/technicians').length;
    await user.click(within(screen.getByRole('navigation', { name: 'Navegación principal' })).getByRole('link', { name: /^Incidentes/ }));
    await user.click(await screen.findByRole('link', { name: 'Caída del almacenamiento' }));
    await h1(/Caída del almacenamiento/);
    await user.click(within(screen.getByRole('region', { name: 'Técnico asignado' })).getByRole('button', { name: 'Asignar técnico' }));
    dialog = await screen.findByRole('dialog', { name: 'Asignar técnico' });
    expect(await within(dialog).findByRole('button', { name: /Elegir a «Ana Pérez»/ })).toBeInTheDocument();
    expect(within(dialog).queryByText('Beto Ruiz')).not.toBeInTheDocument();
    expect(requests('GET', '/api/technicians').length).toBeGreaterThan(before);
    for (const p of listParams(requests).slice(before)) expect(p.active).toBe('true');
  });

  it('editar el nombre de un técnico asignado actualiza el incidente (consultas de incidentes invalidadas)', async () => {
    const assigned = storedIncident({ id: INCIDENT_ID, elementId: NAS.id, technicianId: BETO.id });
    const { user } = setup(`/incidents/${INCIDENT_ID}`, { incidents: [assigned] });
    await h1(/Caída del almacenamiento/);
    await user.click(screen.getByRole('link', { name: 'Ver la ficha del técnico «Beto Ruiz»' }));
    await h1(/Beto Ruiz/);
    await user.click(screen.getByRole('button', { name: 'Editar' }));
    await user.clear(nameField());
    await user.type(nameField(), 'Alberto Ruiz');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await screen.findByText('Cambios guardados.');
    await user.click(within(screen.getByRole('navigation', { name: 'Navegación principal' })).getByRole('link', { name: /^Incidentes/ }));
    await user.click(await screen.findByRole('link', { name: 'Caída del almacenamiento' }));
    expect(await screen.findByRole('link', { name: 'Ver la ficha del técnico «Alberto Ruiz»' })).toBeInTheDocument();
  });
});
