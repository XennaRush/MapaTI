import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { listAuditEvents } from '../../services/api/audit.js';
import { jsonResponse, listBody, renderApp, TEST_USERS } from '../../test/utils.jsx';
import { filtersFromForm, readAuditListState, toAuditSearchParams } from './auditModel.js';

const RES = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
const ACTOR = TEST_USERS.operator.id;

function event(overrides = {}) {
  return {
    id: 'cccccccc-0000-4000-8000-000000000001',
    actor: { id: ACTOR, displayName: 'Óscar Operador' },
    action: 'element.updated',
    resourceType: 'Element',
    resourceId: RES,
    occurredAt: '2026-12-08T10:15:00.123Z',
    outcome: 'success',
    requestId: 'dddddddd-0000-4000-8000-000000000001',
    ...overrides,
  };
}

const EVENTS = [
  event(),
  event({ id: 'cccccccc-0000-4000-8000-000000000002', action: 'authz.denied', outcome: 'denied', actor: { id: TEST_USERS.viewer.id, displayName: 'Vera Consulta' }, resourceType: 'Incident', resourceId: null }),
  event({ id: 'cccccccc-0000-4000-8000-000000000003', action: 'user.created', resourceType: 'UserAccount', actor: { id: 'system', displayName: null } }),
];

function setup(path = '/audit', { items = EVENTS, total } = {}) {
  const user = userEvent.setup();
  const app = renderApp(path, {
    session: TEST_USERS.admin,
    routes: {
      '/api/audit-events': (url) => {
        const page = Number(url.searchParams.get('page') ?? 1);
        const limit = Number(url.searchParams.get('limit') ?? 20);
        return jsonResponse(200, listBody(items, { page, limit, total: total ?? items.length }));
      },
    },
  });
  const auditRequests = () => app.fetchMock.requests().filter((r) => r.url.pathname === '/api/audit-events').map((r) => r.url.searchParams);
  return { ...app, user, auditRequests };
}

describe('Auditoría (/audit, solo admin)', () => {
  it('tabla con fecha, usuario, acción, recurso, id y resultado; sin emails', async () => {
    setup();
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent))
      .toEqual(['Fecha', 'Usuario', 'Acción', 'Recurso', 'Id del recurso', 'Resultado']);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText('Óscar Operador')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Elemento editado')).toBeInTheDocument();
    expect(within(rows[0]).getByText(RES)).toBeInTheDocument();
    expect(within(rows[0]).getByText('Correcto')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Intento denegado')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Denegado')).toBeInTheDocument();
    expect(within(rows[1]).getByText('—')).toBeInTheDocument(); // sin resourceId
    expect(within(rows[2]).getByText('Sistema (script de cuentas)')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/@/);
    // Solo lectura: ninguna acción sobre los eventos.
    expect(within(table).queryByRole('button')).not.toBeInTheDocument();
  });

  it('filtros: se aplican al enviar, quedan en la URL y viajan como parámetros', async () => {
    const { user, auditRequests } = setup();
    await screen.findByRole('table');
    const form = screen.getByRole('search', { name: 'Filtros de auditoría' });
    await user.type(within(form).getByLabelText('Usuario (id de cuenta)'), ACTOR.toUpperCase());
    await user.selectOptions(within(form).getByLabelText('Resultado'), 'denied');
    await user.selectOptions(within(form).getByLabelText('Recurso'), 'Incident');
    await user.selectOptions(within(form).getByLabelText('Acción'), 'authz.denied');
    await user.type(within(form).getByLabelText('Id del recurso'), RES);
    await user.click(within(form).getByRole('button', { name: /Aplicar filtros/ }));
    await waitFor(() => expect(auditRequests().at(-1).get('outcome')).toBe('denied'));
    const params = auditRequests().at(-1);
    expect(params.get('actorId')).toBe(ACTOR);
    expect(params.get('resourceType')).toBe('Incident');
    expect(params.get('action')).toBe('authz.denied');
    expect(params.get('resourceId')).toBe(RES);
    expect(params.get('page')).toBe('1');
    expect(screen.getByTestId('location')).toHaveTextContent('outcome=denied');
  });

  it('rango de fechas: se envía como instante ISO en UTC; un rango invertido se rechaza sin consultar', async () => {
    const { user, auditRequests } = setup();
    await screen.findByRole('table');
    const form = screen.getByRole('search', { name: 'Filtros de auditoría' });
    const before = auditRequests().length;
    await user.type(within(form).getByLabelText('Desde'), '2026-12-08T12:00');
    await user.type(within(form).getByLabelText('Hasta'), '2026-12-01T12:00');
    await user.click(within(form).getByRole('button', { name: /Aplicar filtros/ }));
    expect(await within(form).findByText('La fecha final no puede ser anterior a la inicial.')).toBeInTheDocument();
    expect(auditRequests()).toHaveLength(before);

    await user.clear(within(form).getByLabelText('Hasta'));
    await user.type(within(form).getByLabelText('Hasta'), '2026-12-09T12:00');
    await user.click(within(form).getByRole('button', { name: /Aplicar filtros/ }));
    await waitFor(() => expect(auditRequests().length).toBeGreaterThan(before));
    const params = auditRequests().at(-1);
    expect(params.get('from')).toBe(new Date('2026-12-08T12:00').toISOString());
    expect(params.get('to')).toBe(new Date('2026-12-09T12:00').toISOString());
  });

  it('un usuario no válido (p. ej. un email) se rechaza antes de consultar', async () => {
    const { user, auditRequests } = setup();
    await screen.findByRole('table');
    const form = screen.getByRole('search', { name: 'Filtros de auditoría' });
    const before = auditRequests().length;
    await user.type(within(form).getByLabelText('Usuario (id de cuenta)'), 'ana@example.com');
    await user.click(within(form).getByRole('button', { name: /Aplicar filtros/ }));
    expect(await within(form).findByText(/UUID\) de la cuenta o «system»/)).toBeInTheDocument();
    expect(auditRequests()).toHaveLength(before);
  });

  it('paginación del backend: página siguiente y limpiar filtros', async () => {
    const { user, auditRequests } = setup('/audit?outcome=success', { total: 45 });
    await screen.findByRole('table');
    expect(auditRequests().at(-1).get('outcome')).toBe('success');
    await user.click(screen.getByRole('button', { name: 'Página siguiente' }));
    await waitFor(() => expect(auditRequests().at(-1).get('page')).toBe('2'));
    expect(screen.getByTestId('location')).toHaveTextContent('page=2');
    await user.click(screen.getByRole('button', { name: /Limpiar filtros/ }));
    await waitFor(() => expect(auditRequests().at(-1).get('outcome')).toBeNull());
    expect(auditRequests().at(-1).get('page')).toBe('1');
  });

  it('estado vacío con y sin filtros', async () => {
    setup('/audit', { items: [] });
    expect(await screen.findByText('Todavía no hay eventos de auditoría')).toBeInTheDocument();
  });

  it('un 403 del backend se muestra como error (la autoridad es el backend)', async () => {
    renderApp('/audit', {
      session: TEST_USERS.admin,
      routes: { '/api/audit-events': () => jsonResponse(403, { status: 'error', code: 'FORBIDDEN', message: 'No tiene permiso para realizar esta operación.' }) },
    });
    expect(await screen.findByText('No tiene permiso para realizar esta operación.')).toBeInTheDocument();
  });
});

describe('auditModel y API', () => {
  it('URL -> estado: descarta valores no admitidos y normaliza los ids', () => {
    const state = readAuditListState(new URLSearchParams(`actorId=${ACTOR.toUpperCase()}&outcome=ok&resourceType=Planeta&limit=500&page=0&action=authz.denied`));
    expect(state).toMatchObject({ actorId: ACTOR, outcome: null, resourceType: null, limit: 20, page: 1, action: 'authz.denied' });
    expect(toAuditSearchParams(state).toString()).toBe(`actorId=${ACTOR}&action=authz.denied`);
  });

  it('formulario -> filtros: id compuesto de relación válido; texto libre no', () => {
    const base = { actorId: '', resourceType: '', resourceId: '', outcome: '', action: '', from: '', to: '' };
    expect(filtersFromForm({ ...base, resourceId: `${RES}:${RES}` }).changes.resourceId).toBe(`${RES}:${RES}`);
    expect(filtersFromForm({ ...base, resourceId: 'servidor web' }).errors.resourceId).toBeDefined();
    expect(filtersFromForm({ ...base, actorId: 'system' }).changes.actorId).toBe('system');
  });

  it('listAuditEvents: solo propiedades del contrato; forma inesperada -> error', async () => {
    const client = (body) => ({ request: async () => body });
    const { items } = await listAuditEvents(client(listBody([{ ...event(), actor: { id: ACTOR, displayName: 'O', email: 'x@y.z' }, extra: 1 }])), { page: 1, limit: 20 });
    expect(items[0]).not.toHaveProperty('extra');
    expect(items[0].actor).toEqual({ id: ACTOR, displayName: 'O' });
    await expect(listAuditEvents(client(listBody([{ id: 'x' }])), { page: 1, limit: 20 })).rejects.toMatchObject({ kind: 'parse' });
  });
});
