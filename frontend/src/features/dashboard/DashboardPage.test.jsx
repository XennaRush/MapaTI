import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { deferred, jsonResponse, renderApp, summaryBody } from '../../test/utils.jsx';

/*
 * Panel operativo con la aplicación completa (rutas reales) y la API simulada.
 * summaryBody() es el contrato de GET /api/dashboard/summary (api-dashboard.md).
 */

const ANA = '7e000000-0000-4000-8000-000000000001';
const CARLA = '7e000000-0000-4000-8000-000000000003';
const INC1 = '9a1b2c3d-0000-4000-8000-000000000001';
const INC2 = '9a1b2c3d-0000-4000-8000-000000000002';
const NAS = '0e000000-0000-4000-8000-000000000001';

const kinds = (counts) => summaryBody().data.elements.byKind.map((k) => ({ kind: k.kind, total: counts[k.kind] ?? 0 }));

const FULL = summaryBody({
  elements: { total: 12, active: 10, inactive: 2, byKind: kinds({ server: 5, database: 3, storage: 4 }) },
  incidents: {
    total: 9,
    active: 6,
    unassignedActive: 2,
    byStatus: { open: 4, in_progress: 2, resolved: 2, closed: 1 },
    bySeverity: { low: 1, medium: 2, high: 3, critical: 3 },
    recent: [
      { id: INC1, title: 'Caída del almacenamiento', status: 'in_progress', severity: 'critical', reportedAt: '2026-12-07T09:30:00.000000000Z', element: { id: NAS, name: 'NAS-01' }, technician: { id: ANA, name: 'Ana Pérez' } },
      { id: INC2, title: 'Latencia BD', status: 'open', severity: 'low', reportedAt: '2026-12-07T09:00:00.000Z', element: { id: NAS, name: 'NAS-01' }, technician: null },
    ],
  },
  technicians: {
    total: 4,
    active: 3,
    inactive: 1,
    withActiveIncidents: 2,
    workload: [
      { id: ANA, name: 'Ana Pérez', active: true, activeIncidents: 3 },
      { id: CARLA, name: 'Carla Díaz', active: false, activeIncidents: 1 },
    ],
  },
});

const summaryRoute = (body) => ({ '/api/dashboard/summary': () => jsonResponse(200, body) });
const summaryCalls = (fetchMock) => fetchMock.urls().filter((u) => u.pathname === '/api/dashboard/summary');

async function renderFull(body = FULL) {
  const utils = renderApp('/', { routes: summaryRoute(body) });
  await screen.findByRole('heading', { level: 2, name: 'Infraestructura' });
  return utils;
}

const metric = (name) => screen.getByText(name, { selector: '[class*=metricLabel]' }).parentElement;

describe('Dashboard: métricas', () => {
  it('encabezado con título, descripción, fecha de generación y botón Actualizar', async () => {
    await renderFull();
    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByText('Estado operativo de la infraestructura, los incidentes y los técnicos.')).toBeInTheDocument();
    expect(screen.getByText(/^Datos de /)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actualizar' })).toBeEnabled();
  });

  it('infraestructura: cifras y enlaces solo con filtros reales de los listados', async () => {
    await renderFull();
    const expected = [
      ['Elementos', '12', '/elements'],
      ['Elementos activos', '10', '/elements?status=active'],
      ['Elementos inactivos', '2', '/elements?status=inactive'],
      ['Técnicos', '4', '/technicians'],
      ['Técnicos activos', '3', '/technicians?active=true'],
      ['Técnicos inactivos', '1', '/technicians?active=false'],
    ];
    for (const [label, value, href] of expected) {
      const card = metric(label);
      expect(card).toHaveTextContent(value);
      expect(card).toHaveAttribute('href', href);
    }
    const byKind = screen.getByRole('list', { name: 'Elementos por tipo' });
    expect(within(byKind).getAllByRole('link').map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['Servidor 5', '/elements?kind=server'],
      ['Base de datos 3', '/elements?kind=database'],
      ['Almacenamiento 4', '/elements?kind=storage'],
    ]);
  });

  it('incidentes: abiertos y en curso enlazan al filtro de estado; activos y sin técnico no son enlaces', async () => {
    await renderFull();
    expect(metric('Abiertos')).toHaveTextContent('4');
    expect(metric('Abiertos')).toHaveAttribute('href', '/incidents?status=open');
    expect(metric('En curso')).toHaveAttribute('href', '/incidents?status=in_progress');
    expect(metric('Activos')).toHaveTextContent('6');
    expect(metric('Activos').tagName).toBe('DIV');
    expect(metric('Activos sin técnico')).toHaveTextContent('2');
    expect(metric('Activos sin técnico').tagName).toBe('DIV');
  });

  it('distribución por gravedad: cifra y porcentaje en texto, barras decorativas, enlace al filtro', async () => {
    await renderFull();
    const panel = screen.getByRole('heading', { level: 3, name: 'Incidentes por gravedad' }).parentElement;
    const rows = within(panel).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual(['Crítica3 (33 %)', 'Alta3 (33 %)', 'Media2 (22 %)', 'Baja1 (11 %)']);
    expect(within(rows[0]).getByRole('link', { name: 'Crítica' })).toHaveAttribute('href', '/incidents?severity=critical');
    for (const bar of panel.querySelectorAll('[class*=barTrack]')) expect(bar).toHaveAttribute('aria-hidden', 'true');
    expect(within(panel).getByText('Total: 9 incidentes, en cualquier estado.')).toBeInTheDocument();
  });

  it('carga de técnicos: enlace al detalle, inactivo señalado, número de incidentes activos', async () => {
    await renderFull();
    const panel = screen.getByRole('heading', { level: 3, name: 'Carga de técnicos' }).parentElement;
    const rows = within(panel).getAllByRole('listitem');
    expect(within(rows[0]).getByRole('link', { name: 'Ana Pérez' })).toHaveAttribute('href', `/technicians/${ANA}`);
    expect(rows[0]).toHaveTextContent('3 incidentes activos');
    expect(within(rows[1]).getByText('Inactivo')).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('1 incidente activo');
    expect(within(panel).getByText('2 técnicos tienen incidentes activos.')).toBeInTheDocument();
  });

  it('carga vacía: mensaje explícito', async () => {
    await renderFull(summaryBody({ elements: { total: 1, active: 1 }, technicians: { total: 1, active: 1 } }));
    expect(screen.getByText('Ningún técnico tiene incidentes activos asignados.')).toBeInTheDocument();
    expect(screen.getByText('No hay incidentes registrados.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Nuevo incidente' })).toHaveAttribute('href', '/incidents/new');
  });

  it('incidentes recientes: enlaces al incidente, elemento y técnico; «Sin asignar» sin técnico', async () => {
    await renderFull();
    const table = screen.getByRole('table');
    const [, first, second] = within(table).getAllByRole('row');
    expect(within(first).getByRole('link', { name: 'Caída del almacenamiento' })).toHaveAttribute('href', `/incidents/${INC1}`);
    expect(within(first).getByRole('link', { name: 'NAS-01' })).toHaveAttribute('href', `/elements/${NAS}`);
    expect(within(first).getByRole('link', { name: 'Ana Pérez' })).toHaveAttribute('href', `/technicians/${ANA}`);
    expect(first).toHaveTextContent('En curso');
    expect(first).toHaveTextContent('Crítica');
    expect(within(second).getByText('Sin asignar')).toBeInTheDocument();
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Incidente', 'Estado', 'Gravedad', 'Elemento', 'Técnico', 'Reportado']);
  });

  it('navega al detalle del técnico desde la carga', async () => {
    const user = userEvent.setup();
    await renderFull();
    const panel = screen.getByRole('heading', { level: 3, name: 'Carga de técnicos' }).parentElement;
    await user.click(within(panel).getByRole('link', { name: 'Ana Pérez' }));
    // Técnicos es un fragmento diferido: la navegación termina al cargarlo.
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`/technicians/${ANA}`));
  });
});

describe('Dashboard: estados', () => {
  it('carga: esqueleto accesible mientras llega el resumen', async () => {
    const pending = deferred();
    renderApp('/', { routes: { '/api/dashboard/summary': () => pending.promise } });
    expect(screen.getByRole('status', { name: 'Cargando el resumen operativo' })).toBeInTheDocument();
    pending.resolve(jsonResponse(200, FULL));
    expect(await screen.findByRole('heading', { level: 2, name: 'Infraestructura' })).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Cargando el resumen operativo' })).not.toBeInTheDocument();
  });

  it('grafo vacío: estado vacío con accesos para crear, sin tarjetas a cero', async () => {
    renderApp('/');
    expect(await screen.findByText('Todavía no hay datos')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Nuevo elemento' })).toHaveAttribute('href', '/elements/new');
    expect(screen.getByRole('link', { name: 'Nuevo técnico' })).toHaveAttribute('href', '/technicians/new');
    expect(screen.queryByRole('heading', { name: 'Infraestructura' })).not.toBeInTheDocument();
  });

  it('error: mensaje y reintento; al reintentar se muestran los datos', async () => {
    const user = userEvent.setup();
    let fail = true;
    renderApp('/', {
      routes: { '/api/dashboard/summary': () => (fail ? jsonResponse(500, { status: 'error', message: 'Error interno del servidor.' }) : jsonResponse(200, FULL)) },
    });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo cargar el resumen operativo');
    fail = false;
    await user.click(within(alert).getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Infraestructura' })).toBeInTheDocument();
  });

  it('respuesta 2xx con forma distinta del contrato: se trata como error, no como datos', async () => {
    renderApp('/', { routes: { '/api/dashboard/summary': () => jsonResponse(200, { status: 'ok', data: { generatedAt: 'x', elements: {} } }) } });
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar el resumen operativo');
  });

  it('disponibilidad parcial: el resumen falla y las tarjetas de salud siguen funcionando', async () => {
    renderApp('/', { routes: { '/api/dashboard/summary': () => jsonResponse(503, { status: 'error', message: 'Servicio no disponible.' }) } });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(await within(screen.getByRole('region', { name: 'API del backend' })).findByText('En línea')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Accesos rápidos' })).toBeInTheDocument();
  });

  it('disponibilidad parcial: Neo4j sin conexión y el resumen se muestra', async () => {
    renderApp('/', {
      routes: {
        ...summaryRoute(FULL),
        '/api/health/neo4j': () => jsonResponse(503, { status: 'error', neo4j: 'unreachable', message: 'No fue posible conectar con la base de datos.', timestamp: 't' }),
      },
    });
    expect(await screen.findByRole('heading', { level: 2, name: 'Infraestructura' })).toBeInTheDocument();
    expect(await within(screen.getByRole('region', { name: 'Base de datos Neo4j' })).findByText('Sin conexión')).toBeInTheDocument();
  });
});

describe('Dashboard: actualización y caché', () => {
  it('una sola petición del resumen al abrir; sin sondeo periódico', async () => {
    const { fetchMock } = await renderFull();
    expect(summaryCalls(fetchMock)).toHaveLength(1);
    expect(summaryCalls(fetchMock)[0].search).toBe('');
  });

  it('Actualizar vuelve a pedir el resumen y la salud, y muestra los datos nuevos', async () => {
    const user = userEvent.setup();
    let body = FULL;
    const { fetchMock } = renderApp('/', { routes: { '/api/dashboard/summary': () => jsonResponse(200, body) } });
    await screen.findByRole('heading', { level: 2, name: 'Infraestructura' });
    body = summaryBody({ ...FULL.data, elements: { ...FULL.data.elements, total: 13 } });
    await user.click(screen.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(metric('Elementos')).toHaveTextContent('13'));
    expect(summaryCalls(fetchMock)).toHaveLength(2);
    expect(fetchMock.urls().filter((u) => u.pathname === '/api/health')).toHaveLength(2);
  });

  it('durante la actualización: botón desactivado y «Actualizando…»', async () => {
    const user = userEvent.setup();
    let pending = null;
    renderApp('/', { routes: { '/api/dashboard/summary': () => pending?.promise ?? jsonResponse(200, FULL) } });
    await screen.findByRole('heading', { level: 2, name: 'Infraestructura' });
    pending = deferred();
    await user.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(screen.getByRole('button', { name: 'Actualizar' })).toBeDisabled();
    expect(screen.getByText('Actualizando…')).toBeInTheDocument();
    pending.resolve(jsonResponse(200, FULL));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Actualizar' })).toBeEnabled());
  });

  it('actualización fallida: se conservan los datos anteriores con un aviso', async () => {
    const user = userEvent.setup();
    let fail = false;
    renderApp('/', { routes: { '/api/dashboard/summary': () => (fail ? jsonResponse(500, { status: 'error', message: 'Error interno del servidor.' }) : jsonResponse(200, FULL)) } });
    await screen.findByRole('heading', { level: 2, name: 'Infraestructura' });
    fail = true;
    await user.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(await screen.findByText('No se pudo actualizar el resumen')).toBeInTheDocument();
    expect(metric('Elementos')).toHaveTextContent('12');
  });
});

describe('Dashboard: datos personales', () => {
  it('propiedades fuera del contrato (p. ej. un email) se descartan y no se muestran', async () => {
    const leaky = structuredClone(FULL);
    leaky.data.technicians.workload[0].email = 'ana.perez@example.test';
    leaky.data.incidents.recent[0].technician.email = 'ana.perez@example.test';
    leaky.data.incidents.recent[0].description = 'Descripción interna';
    const { container } = await renderFull(leaky);
    expect(container.textContent).not.toMatch(/@|Descripción interna/);
  });
});
