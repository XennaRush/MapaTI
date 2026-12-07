import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { createIncidentsBackend, storedIncident, technician } from '../../test/incidentsBackend.js';
import { createElementsBackend, deferred, element, jsonResponse, renderApp } from '../../test/utils.jsx';

// Cytoscape sin lienzo (jsdom), como en las pruebas del explorador: solo para navegar al mapa.
vi.mock('cytoscape', async (importOriginal) => {
  const real = (await importOriginal()).default;
  return { default: (options) => real({ ...options, container: undefined, headless: true, styleEnabled: true }) };
});

const NAS = element({ id: '11111111-1111-4111-8111-111111111111', name: 'NAS-01', kind: 'storage' });
const ANA = technician();
const BETO = technician({ id: '7e000000-0000-4000-8000-000000000002', name: 'Beto Ruiz', specialty: undefined, email: 'beto@example.test' });
const CARLA = technician({ id: '7e000000-0000-4000-8000-000000000003', name: 'Carla Díaz', active: false, email: 'carla@example.test' });
const ID = '9a1b2c3d-0000-4000-8000-000000000001';
const PATH = `/incidents/${ID}`;

function setup({ incident = {}, technicians = [ANA, BETO, CARLA], routes = {}, strict, path = PATH } = {}) {
  const elements = createElementsBackend([NAS]);
  const backend = createIncidentsBackend({
    elements: elements.items,
    incidents: [storedIncident({ id: ID, elementId: NAS.id, description: 'Sin acceso al volumen', ...incident })],
    technicians,
  });
  const route = (url, init) => (url.pathname.startsWith('/api/incidents') || url.pathname.startsWith('/api/technicians')
    ? backend.handler(url, init) : elements.handler(url, init));
  const user = userEvent.setup();
  const app = renderApp(path, { routes: { '*': route, ...routes }, strict });
  const requests = (method, pathname) => app.fetchMock.requests().filter((r) => r.method === method && (!pathname || r.url.pathname === pathname));
  const stored = () => backend.items.find((i) => i.id === ID);
  return { ...app, backend, elements, user, requests, stored };
}

const heading = () => screen.findByRole('heading', { level: 1 });
const actions = () => screen.getByRole('group', { name: 'Acciones del incidente' });
const technicianSection = () => screen.getByRole('region', { name: 'Técnico asignado' });
const confirmIn = async (user, name, button) => user.click(within(await screen.findByRole('alertdialog', { name })).getByRole('button', { name: button }));

describe('Detalle del incidente', () => {
  it('resumen, elemento afectado con accesos, descripción, técnico y fechas reales', async () => {
    setup({ incident: { technicianId: ANA.id } });
    expect(await heading()).toHaveTextContent('Caída del almacenamiento');
    expect(screen.getByText('Gravedad:', { exact: false })).toBeInTheDocument();
    const summary = screen.getByRole('region', { name: 'Resumen del incidente' });
    expect(within(summary).getAllByText('Alta').length).toBeGreaterThan(0);
    expect(within(summary).getAllByText('Abierto').length).toBeGreaterThan(0);
    expect(within(summary).getByText('Sin acceso al volumen')).toBeInTheDocument();
    // Ciclo de vida: estado actual marcado, sin fechas de transición inventadas.
    const steps = within(screen.getByRole('list', { name: 'Ciclo de vida del incidente' })).getAllByRole('listitem');
    expect(steps.map((s) => s.getAttribute('aria-current'))).toEqual(['step', null, null, null]);

    const elementCard = screen.getByRole('region', { name: 'Elemento afectado' });
    expect(within(elementCard).getByText('NAS-01')).toBeInTheDocument();
    expect(within(elementCard).getByRole('link', { name: 'Ver elemento «NAS-01»' })).toHaveAttribute('href', `/elements/${NAS.id}`);
    expect(within(elementCard).getByRole('link', { name: 'Analizar impacto de «NAS-01»' })).toHaveAttribute('href', `/impact?elementId=${NAS.id}`);
    expect(within(elementCard).getByRole('link', { name: 'Visualizar «NAS-01» en el mapa' })).toHaveAttribute('href', `/relationships?rootId=${NAS.id}`);
    // OCCURRED_ON inmutable: no hay forma de cambiar el elemento.
    expect(screen.queryByRole('button', { name: /elemento/i })).not.toBeInTheDocument();

    expect(within(technicianSection()).getByText('Ana Pérez')).toBeInTheDocument();
    expect(screen.queryByText(/@example\.test/)).not.toBeInTheDocument();
    const dates = screen.getByRole('region', { name: 'Fechas' });
    expect(dates).toHaveTextContent('Reportado:');
    expect(dates).not.toHaveTextContent('Resuelto:');
  });

  it('→ Análisis de impacto del elemento afectado (sin ejecutarlo solo)', async () => {
    const { user, requests } = setup();
    await user.click(await screen.findByRole('link', { name: 'Analizar impacto de «NAS-01»' }));
    expect(screen.getByTestId('location')).toHaveTextContent(`/impact?elementId=${NAS.id}`);
    expect(await screen.findByRole('button', { name: 'Analizar impacto' })).toBeInTheDocument();
    expect(requests('GET', `/api/elements/${NAS.id}/impact`)).toHaveLength(0);
  });

  it('→ Graph Explorer centrado en el elemento: solo topología de elementos, sin nodos de incidentes', async () => {
    const { user, requests } = setup();
    await user.click(await screen.findByRole('link', { name: 'Visualizar «NAS-01» en el mapa' }));
    // Ruta diferida (Cytoscape): se espera a que cargue.
    expect(await screen.findByRole('heading', { level: 1, name: 'Relaciones' }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(`/relationships?rootId=${NAS.id}`);
    const mapList = await screen.findByRole('region', { name: 'Elementos del mapa' });
    expect(within(mapList).getByText('NAS-01')).toBeInTheDocument();
    expect(within(mapList).queryByText('Caída del almacenamiento')).not.toBeInTheDocument();
    // El mapa no consulta incidentes ni técnicos.
    const afterNavigation = requests('GET').filter((r) => r.url.pathname.startsWith('/api/incidents'));
    expect(afterNavigation.every((r) => r.url.pathname === `/api/incidents/${ID}`)).toBe(true);
  });

  it('→ ficha del elemento', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('link', { name: 'Ver elemento «NAS-01»' }));
    expect(await screen.findByRole('heading', { level: 1, name: /NAS-01/ })).toBeInTheDocument();
  });

  it('identificador no válido o incidente inexistente', async () => {
    setup({ path: '/incidents/abc' });
    expect(await screen.findByText('Identificador no válido')).toBeInTheDocument();
    setup({ path: '/incidents/9a1b2c3d-0000-4000-8000-0000000000ff' });
    expect(await screen.findByText('Incidente no encontrado')).toBeInTheDocument();
  });

  it('StrictMode: una sola consulta del detalle llega a completarse (el doble montaje cancela la primera)', async () => {
    const { fetchMock } = setup({ strict: true });
    expect(await heading()).toHaveTextContent('Caída del almacenamiento');
    const detailCalls = fetchMock.mock.calls.filter(([u]) => new URL(u).pathname === `/api/incidents/${ID}`);
    expect(detailCalls.filter(([, init]) => !init.signal.aborted)).toHaveLength(1);
  });
});

describe('Edición', () => {
  it('título, descripción (vaciar = eliminar) y gravedad: solo los cambios, sin estado ni elemento', async () => {
    const { user, requests, stored } = setup();
    await heading();
    await user.click(within(actions()).getByRole('button', { name: 'Editar' }));
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled();
    // Solo title, severity y description: ni el elemento, ni el estado, ni fechas ni técnico.
    const form = screen.getByRole('region', { name: 'Editar incidente' });
    expect(within(form).getAllByRole('textbox').map((f) => f.labels[0].textContent)).toEqual(['Título*', 'Descripción(opcional)']);
    expect(within(form).getAllByRole('combobox').map((f) => f.labels[0].textContent)).toEqual(['Gravedad*']);
    await user.clear(screen.getByLabelText(/^Título/));
    await user.type(screen.getByLabelText(/^Título/), 'Caída total del NAS');
    await user.clear(screen.getByLabelText(/^Descripción/));
    await user.selectOptions(screen.getByLabelText(/^Gravedad/), 'critical');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('Cambios guardados en «Caída total del NAS».')).toBeInTheDocument();
    expect(requests('PATCH').map((r) => r.body)).toEqual([{ title: 'Caída total del NAS', description: null, severity: 'critical' }]);
    expect(stored()).not.toHaveProperty('description');
    expect(stored().status).toBe('open');
    expect(await heading()).toHaveTextContent('Caída total del NAS');
  });

  it('cancelar sin cambios no pregunta; con cambios pide confirmación', async () => {
    const { user, requests } = setup();
    await heading();
    await user.click(within(actions()).getByRole('button', { name: 'Editar' }));
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.getByRole('group', { name: 'Acciones del incidente' })).toBeInTheDocument();
    await user.click(within(actions()).getByRole('button', { name: 'Editar' }));
    await user.type(screen.getByLabelText(/^Título/), ' (borrador)');
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    await confirmIn(user, '¿Descartar los cambios?', 'Descartar cambios');
    expect(await heading()).toHaveTextContent('Caída del almacenamiento');
    expect(requests('PATCH')).toHaveLength(0);
  });

  it('cambios sin guardar: confirmación al navegar', async () => {
    const { user } = setup();
    await heading();
    await user.click(within(actions()).getByRole('button', { name: 'Editar' }));
    await user.type(screen.getByLabelText(/^Título/), 'x');
    await user.click(screen.getByRole('link', { name: 'Volver a incidentes' }));
    expect(await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' })).toBeInTheDocument();
  });

  it('in_progress: editable y con cambios de técnico, pero sin eliminación', async () => {
    setup({ incident: { status: 'in_progress' } });
    await heading();
    expect(within(actions()).getByRole('button', { name: 'Editar' })).toBeEnabled();
    expect(within(actions()).queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
    expect(within(technicianSection()).getByRole('button', { name: 'Asignar técnico' })).toBeEnabled();
  });

  it.each(['resolved', 'closed'])('%s: sin edición, sin cambios de técnico y sin eliminación', async (status) => {
    setup({ incident: { status, resolvedAt: '2026-12-06T11:00:00.000000000Z', technicianId: ANA.id } });
    await heading();
    expect(within(actions()).queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    expect(within(actions()).queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
    expect(within(technicianSection()).queryByRole('button')).not.toBeInTheDocument();
    expect(within(technicianSection()).getByText('Ana Pérez')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Fechas' })).toHaveTextContent('Resuelto:');
  });

  it('409 al guardar (el incidente dejó de ser editable): aviso real y estado vuelto a consultar', async () => {
    const { user, stored } = setup();
    await heading();
    await user.click(within(actions()).getByRole('button', { name: 'Editar' }));
    await user.type(screen.getByLabelText(/^Título/), ' bis');
    Object.assign(stored(), { status: 'resolved', resolvedAt: '2026-12-06T12:00:00.000000000Z' });
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('Solo se pueden editar incidentes en estado open o in_progress.')).toBeInTheDocument();
    expect(screen.getByText('Se ha vuelto a consultar el estado actual del incidente.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('Resuelto').length).toBeGreaterThan(0));
  });

  it('edición sin respuesta: resultado no confirmado, valores conservados y lectura marcada como provisional', async () => {
    const { user, requests } = setup({ routes: { [`PATCH /api/incidents/${ID}`]: () => { throw new TypeError('Failed to fetch'); } } });
    await heading();
    await user.click(within(actions()).getByRole('button', { name: 'Editar' }));
    await user.type(screen.getByLabelText(/^Título/), ' bis');
    const before = requests('GET', `/api/incidents/${ID}`).length;
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('No se pudo confirmar si los cambios se guardaron')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Título/)).toHaveValue('Caída del almacenamiento bis');
    await waitFor(() => expect(requests('GET', `/api/incidents/${ID}`).length).toBeGreaterThan(before));
    expect(requests('PATCH')).toHaveLength(1);
  });
});

describe('Ciclo de vida', () => {
  it('open → in_progress → resolved → closed, una transición por acción, con confirmación y fechas reales', async () => {
    const { user, requests, stored } = setup();
    await heading();
    expect(within(actions()).queryByRole('button', { name: 'Marcar como resuelto' })).not.toBeInTheDocument();

    await user.click(within(actions()).getByRole('button', { name: 'Iniciar atención' }));
    await confirmIn(user, '¿Iniciar la atención del incidente?', 'Iniciar atención');
    expect(await screen.findByText('La atención del incidente se ha iniciado.')).toBeInTheDocument();
    expect(stored().status).toBe('in_progress');
    expect(within(actions()).queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();

    await user.click(within(actions()).getByRole('button', { name: 'Marcar como resuelto' }));
    await confirmIn(user, '¿Marcar el incidente como resuelto?', 'Marcar como resuelto');
    expect(await screen.findByText('El incidente se ha marcado como resuelto.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Fechas' })).toHaveTextContent('Resuelto:');
    const resolvedAt = stored().resolvedAt;
    expect(resolvedAt).not.toBeNull();

    await user.click(within(actions()).getByRole('button', { name: 'Cerrar incidente' }));
    await confirmIn(user, '¿Cerrar el incidente?', 'Cerrar incidente');
    expect(await screen.findByText('El incidente se ha cerrado.')).toBeInTheDocument();
    expect(stored()).toMatchObject({ status: 'closed', resolvedAt });
    // Estado final: ninguna transición, sin reapertura; el foco vuelve al título.
    expect(within(actions()).queryByRole('button', { name: /Iniciar|resuelto|Cerrar|Reabrir/ })).not.toBeInTheDocument();
    expect(screen.getByText('Incidente cerrado: es el estado final y no admite más cambios.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    expect(requests('POST').map((r) => [r.url.pathname.split('/').at(-1), r.body])).toEqual([['start', undefined], ['resolve', undefined], ['close', undefined]]);
  });

  it('solo con teclado: acción, confirmación y aviso anunciado', async () => {
    const { user, stored } = setup();
    await heading();
    const start = within(actions()).getByRole('button', { name: 'Iniciar atención' });
    start.focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('alertdialog', { name: '¿Iniciar la atención del incidente?' });
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    await user.tab();
    expect(within(dialog).getByRole('button', { name: 'Iniciar atención' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect((await screen.findByText('La atención del incidente se ha iniciado.')).closest('[role]')).toHaveAttribute('role', 'status');
    expect(stored().status).toBe('in_progress');
    // El foco vuelve al botón del ciclo de vida, que ahora ofrece la siguiente transición.
    await waitFor(() => expect(within(actions()).getByRole('button', { name: 'Marcar como resuelto' })).toHaveFocus());
  });

  it('cancelar la confirmación no envía nada', async () => {
    const { user, requests } = setup();
    await heading();
    await user.click(within(actions()).getByRole('button', { name: 'Iniciar atención' }));
    await confirmIn(user, '¿Iniciar la atención del incidente?', 'Cancelar');
    expect(requests('POST')).toHaveLength(0);
  });

  it('conflicto concurrente (409): mensaje del backend, estado real releído y sin cambio local artificial', async () => {
    const { user, stored } = setup();
    await heading();
    stored().status = 'in_progress'; // otro usuario ya lo inició
    await user.click(within(actions()).getByRole('button', { name: 'Iniciar atención' }));
    await confirmIn(user, '¿Iniciar la atención del incidente?', 'Iniciar atención');
    expect(await screen.findByText('El incidente ya está en estado in_progress.')).toBeInTheDocument();
    expect(screen.getByText('No se pudo iniciar la atención del incidente.')).toBeInTheDocument();
    expect(await within(actions()).findByRole('button', { name: 'Marcar como resuelto' })).toBeInTheDocument();
  });

  it('una sola petición aunque se pulse dos veces', async () => {
    const gate = deferred();
    const { user, requests, backend } = setup({ routes: { [`POST /api/incidents/${ID}/start`]: async (url, init) => { await gate.promise; return backend.handler(url, init); } } });
    await heading();
    await user.click(within(actions()).getByRole('button', { name: 'Iniciar atención' }));
    const dialog = await screen.findByRole('alertdialog', { name: '¿Iniciar la atención del incidente?' });
    await user.click(within(dialog).getByRole('button', { name: 'Iniciar atención' }));
    expect(within(dialog).getByRole('button', { name: 'Iniciando…' })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Iniciando…' }));
    gate.resolve();
    await screen.findByText('La atención del incidente se ha iniciado.');
    expect(requests('POST')).toHaveLength(1);
  });

  it('transición sin respuesta: no confirmada, relectura provisional y opción de actualizar', async () => {
    const { user, requests } = setup({ routes: { [`POST /api/incidents/${ID}/start`]: () => { throw new TypeError('Failed to fetch'); } } });
    await heading();
    const before = requests('GET', `/api/incidents/${ID}`).length;
    await user.click(within(actions()).getByRole('button', { name: 'Iniciar atención' }));
    await confirmIn(user, '¿Iniciar la atención del incidente?', 'Iniciar atención');
    expect(await screen.findByText('No se pudo confirmar el inicio de la atención.')).toBeInTheDocument();
    expect(screen.getByText(/pueden no reflejar todavía esta operación/)).toBeInTheDocument();
    await waitFor(() => expect(requests('GET', `/api/incidents/${ID}`).length).toBeGreaterThan(before));
    expect(requests('POST')).toHaveLength(1);
    await user.click(within(actions()).getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(requests('GET', `/api/incidents/${ID}`).length).toBeGreaterThan(before + 1));
  });
});

describe('Eliminación', () => {
  it('solo open: confirmación con las consecuencias; elimina el incidente y conserva elemento y técnico', async () => {
    const { user, requests, backend, elements } = setup({ incident: { technicianId: ANA.id } });
    await heading();
    await user.click(within(actions()).getByRole('button', { name: 'Eliminar' }));
    const dialog = await screen.findByRole('alertdialog', { name: '¿Eliminar el incidente?' });
    expect(dialog).toHaveTextContent('OCCURRED_ON');
    expect(dialog).toHaveTextContent('ASSIGNED_TO');
    expect(dialog).toHaveTextContent('El elemento afectado «NAS-01» se conserva.');
    expect(dialog).toHaveTextContent('El técnico «Ana Pérez» se conserva.');
    await user.click(within(dialog).getByRole('button', { name: 'Eliminar incidente' }));

    expect(await screen.findByText('El incidente «Caída del almacenamiento» se ha eliminado.')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/incidents$/);
    expect(requests('DELETE', `/api/incidents/${ID}`)).toHaveLength(1);
    expect(requests('DELETE', `/api/incidents/${ID}`)[0].body).toBeUndefined();
    expect(backend.items).toHaveLength(0);
    expect(elements.items).toHaveLength(1);
    expect(backend.techs.find((t) => t.id === ANA.id)).toBeDefined();
    // Sin otra lectura del detalle eliminado.
    expect(requests('GET', `/api/incidents/${ID}`)).toHaveLength(1);
  });

  it('cancelar no elimina', async () => {
    const { user, requests } = setup();
    await heading();
    await user.click(within(actions()).getByRole('button', { name: 'Eliminar' }));
    await confirmIn(user, '¿Eliminar el incidente?', 'Cancelar');
    expect(requests('DELETE')).toHaveLength(0);
  });

  it('409 (el incidente cambió de estado): error real y estado releído', async () => {
    const { user, stored } = setup();
    await heading();
    stored().status = 'in_progress';
    await user.click(within(actions()).getByRole('button', { name: 'Eliminar' }));
    await confirmIn(user, '¿Eliminar el incidente?', 'Eliminar incidente');
    expect(await screen.findByText('Solo se pueden eliminar incidentes en estado open. Los demás conservan su historial.')).toBeInTheDocument();
    await waitFor(() => expect(within(actions()).queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument());
  });

  it('sin respuesta: no se muestra como eliminado; si la relectura no lo encuentra, se indica sin confirmar', async () => {
    const { user, backend } = setup({
      routes: { [`DELETE /api/incidents/${ID}`]: () => { backend.items.splice(0, 1); throw new TypeError('Failed to fetch'); } },
    });
    await heading();
    await user.click(within(actions()).getByRole('button', { name: 'Eliminar' }));
    await confirmIn(user, '¿Eliminar el incidente?', 'Eliminar incidente');
    expect(await screen.findByText('No se pudo confirmar la eliminación de «Caída del almacenamiento».')).toBeInTheDocument();
    expect(screen.queryByText('El incidente «Caída del almacenamiento» se ha eliminado.')).not.toBeInTheDocument();
    expect(await screen.findByText('Incidente no encontrado')).toBeInTheDocument();
    expect(screen.getByText('No se pudo confirmar la eliminación de «Caída del almacenamiento».')).toBeInTheDocument();
  });
});

describe('Asignación de técnico', () => {
  const openPicker = async (user, name) => {
    await user.click(within(technicianSection()).getByRole('button', { name }));
    return screen.findByRole('dialog', { name: name === 'Asignar técnico' ? 'Asignar técnico' : 'Reasignar técnico' });
  };

  it('asignar: solo técnicos activos (sin email), búsqueda por nombre y una sola petición PUT', async () => {
    const { user, requests, stored } = setup();
    await heading();
    const dialog = await openPicker(user, 'Asignar técnico');
    const list = await within(dialog).findByRole('list', { name: 'Técnicos activos' });
    expect(within(list).getAllByRole('listitem').map((li) => li.querySelector('span').textContent)).toEqual(['Ana Pérez', 'Beto Ruiz']);
    expect(dialog).toHaveTextContent('Almacenamiento');
    expect(dialog).toHaveTextContent('Sin especialidad registrada');
    expect(dialog).not.toHaveTextContent('@');
    expect(Object.fromEntries(requests('GET', '/api/technicians')[0].url.searchParams)).toEqual({ page: '1', limit: '10', active: 'true', sortBy: 'name', sortOrder: 'asc' });

    await user.type(within(dialog).getByRole('searchbox', { name: 'Buscar técnico por nombre' }), 'beto');
    await waitFor(() => expect(within(dialog).getAllByRole('listitem')).toHaveLength(1));
    expect(requests('GET', '/api/technicians').at(-1).url.searchParams.get('search')).toBe('beto');

    await user.click(within(dialog).getByRole('button', { name: `Elegir a «Beto Ruiz» (${BETO.id})` }));
    await user.click(within(dialog).getByRole('button', { name: 'Asignar a «Beto Ruiz»' }));
    expect(await screen.findByText('«Beto Ruiz» se ha asignado al incidente.')).toBeInTheDocument();
    expect(requests('PUT').map((r) => r.body)).toEqual([{ technicianId: BETO.id }]);
    expect(stored().technicianId).toBe(BETO.id);
    expect(within(technicianSection()).getByText('Beto Ruiz')).toBeInTheDocument();
  });

  it('reasignar: sustitución directa con un PUT (sin desasignar antes); el actual no se puede volver a elegir', async () => {
    const { user, requests, stored } = setup({ incident: { technicianId: ANA.id } });
    await heading();
    const dialog = await openPicker(user, 'Reasignar técnico');
    expect(dialog).toHaveTextContent('Asignado actualmente: Ana Pérez');
    const ana = (await within(dialog).findAllByRole('listitem'))[0];
    expect(within(ana).queryByRole('button')).not.toBeInTheDocument();
    expect(ana).toHaveTextContent('Asignado actualmente');
    await user.click(within(dialog).getByRole('button', { name: /Elegir a «Beto Ruiz»/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Reasignar a «Beto Ruiz»' }));
    expect(await screen.findByText('Técnico reasignado: ahora es «Beto Ruiz».')).toBeInTheDocument();
    expect(requests('PUT')).toHaveLength(1);
    expect(requests('DELETE')).toHaveLength(0);
    expect(stored().technicianId).toBe(BETO.id);
  });

  it('desasignar con confirmación', async () => {
    const { user, requests, stored } = setup({ incident: { technicianId: ANA.id } });
    await heading();
    await user.click(within(technicianSection()).getByRole('button', { name: 'Desasignar' }));
    const dialog = await screen.findByRole('alertdialog', { name: '¿Desasignar el técnico?' });
    expect(dialog).toHaveTextContent('El técnico no se elimina ni cambia su estado');
    await user.click(within(dialog).getByRole('button', { name: 'Desasignar' }));
    expect(await screen.findByText('«Ana Pérez» ya no está asignado al incidente.')).toBeInTheDocument();
    expect(requests('DELETE', `/api/incidents/${ID}/technician`)).toHaveLength(1);
    expect(stored().technicianId).toBeNull();
    expect(within(technicianSection()).getByText('Sin técnico asignado.')).toBeInTheDocument();
  });

  it('técnico inactivo ya asignado: sigue visible como asignado, se puede desasignar y no se ofrece en el selector', async () => {
    const { user } = setup({ incident: { technicianId: CARLA.id } });
    await heading();
    const section = technicianSection();
    expect(within(section).getByText('Carla Díaz')).toBeInTheDocument();
    expect(within(section).getByText('Inactivo')).toBeInTheDocument();
    expect(within(section).getByText(/conserva esta asignación, pero no admite asignaciones nuevas/)).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Desasignar' })).toBeEnabled();
    const dialog = await openPicker(user, 'Reasignar técnico');
    await within(dialog).findByRole('list', { name: 'Técnicos activos' });
    expect(dialog).not.toHaveTextContent('Elegir a «Carla Díaz»');
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(2);
  });

  it('técnico inexistente (404) o desactivado entretanto (409): el diálogo sigue abierto con el motivo', async () => {
    const { user, backend, requests } = setup();
    await heading();
    const dialog = await openPicker(user, 'Asignar técnico');
    await within(dialog).findByRole('list', { name: 'Técnicos activos' });
    backend.techs.find((t) => t.id === ANA.id).active = false;
    await user.click(within(dialog).getByRole('button', { name: /Elegir a «Ana Pérez»/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Asignar a «Ana Pérez»' }));
    expect(await within(dialog).findByText('El técnico está inactivo y no admite asignaciones nuevas.')).toBeInTheDocument();
    // La lista se vuelve a pedir y ya no ofrece al técnico desactivado.
    await waitFor(() => expect(within(dialog).queryByRole('button', { name: /Elegir a «Ana Pérez»/ })).not.toBeInTheDocument());

    backend.techs.splice(backend.techs.findIndex((t) => t.id === BETO.id), 1);
    await user.click(within(dialog).getByRole('button', { name: /Elegir a «Beto Ruiz»/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Asignar a «Beto Ruiz»' }));
    expect(await within(dialog).findByText('El técnico no existe.')).toBeInTheDocument();
    expect(requests('PUT')).toHaveLength(2);
  });

  it('sin técnicos activos: estado vacío explicativo, sin crear técnicos', async () => {
    const { user, requests } = setup({ technicians: [CARLA] });
    await heading();
    const dialog = await openPicker(user, 'Asignar técnico');
    expect(await within(dialog).findByText('No hay técnicos activos disponibles.')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Ir a la administración de técnicos' })).toHaveAttribute('href', '/technicians');
    expect(within(dialog).getByRole('button', { name: 'Asignar' })).toBeDisabled();
    expect(requests('POST', '/api/technicians')).toHaveLength(0);
  });

  it('sin técnicos activos: tras reactivar uno, «Volver a consultar» lo ofrece (solo activos)', async () => {
    const { user, backend } = setup({ technicians: [CARLA] });
    await heading();
    const dialog = await openPicker(user, 'Asignar técnico');
    await within(dialog).findByText('No hay técnicos activos disponibles.');
    backend.techs.find((t) => t.id === CARLA.id).active = true; // reactivado en otra pestaña
    await user.click(within(dialog).getByRole('button', { name: 'Volver a consultar' }));
    expect(await within(dialog).findByRole('button', { name: /Elegir a «Carla Díaz»/ })).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('@');
  });

  it('el técnico asignado enlaza con su ficha en la administración de técnicos', async () => {
    const { user } = setup({ incident: { technicianId: ANA.id } });
    await heading();
    const region = screen.getByRole('region', { name: 'Técnico asignado' });
    await user.click(within(region).getByRole('link', { name: 'Ver la ficha del técnico «Ana Pérez»' }));
    expect(await screen.findByRole('heading', { level: 1, name: /Ana Pérez/ })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(`/technicians/${ANA.id}`);
  });

  it('asignación sin respuesta: no confirmada, sin reintento automático', async () => {
    const { user, requests } = setup({ routes: { [`PUT /api/incidents/${ID}/technician`]: () => { throw new TypeError('Failed to fetch'); } } });
    await heading();
    const dialog = await openPicker(user, 'Asignar técnico');
    await user.click(await within(dialog).findByRole('button', { name: /Elegir a «Ana Pérez»/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Asignar a «Ana Pérez»' }));
    expect(await screen.findByText('No se pudo confirmar la asignación del técnico.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(requests('PUT')).toHaveLength(1);
  });

  it('error del listado de técnicos: mensaje y reintento', async () => {
    const { user } = setup({ routes: { '/api/technicians': () => jsonResponse(500, { status: 'error', message: 'x' }) } });
    await heading();
    const dialog = await openPicker(user, 'Asignar técnico');
    expect(await within(dialog).findByText('No se pudieron cargar los técnicos.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
  });
});

describe('Ficha del elemento → incidentes', () => {
  it('acción «Registrar incidente» y enlace a sus incidentes', async () => {
    setup({ path: `/elements/${NAS.id}` });
    expect(await screen.findByRole('link', { name: 'Registrar incidente' })).toHaveAttribute('href', `/incidents/new?elementId=${NAS.id}`);
    expect(screen.getByRole('link', { name: 'Ver los incidentes de este elemento' })).toHaveAttribute('href', `/incidents?elementId=${NAS.id}`);
    expect(screen.queryByText('Próximamente en esta vista')).not.toBeInTheDocument();
  });
});
