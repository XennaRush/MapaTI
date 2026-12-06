import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { createElementsBackend, deferred, element, jsonResponse, renderApp } from '../../test/utils.jsx';

const SRV = element({ id: '11111111-1111-4111-8111-111111111111', name: 'SRV-WEB-01', description: 'Servidor web', location: 'Rack 3' });
const DB = element({ id: '22222222-2222-4222-8222-222222222222', name: 'DB-CORE', kind: 'database', status: 'inactive' });

function setup(path, { initial = [SRV, DB], routes = {}, state } = {}) {
  const backend = createElementsBackend(initial);
  const user = userEvent.setup();
  const app = renderApp(path, { routes: { '*': backend.handler, ...routes }, state });
  const requests = (method, pathname) => app.fetchMock.requests().filter((r) => r.method === method && (!pathname || r.url.pathname === pathname));
  return { ...app, backend, user, requests };
}

const nameField = () => screen.getByLabelText(/^Nombre/);
const kindField = () => screen.getByLabelText(/^Tipo/);
const descriptionField = () => screen.getByLabelText(/^Descripción/);
const locationField = () => screen.getByLabelText(/^Ubicación/);

describe('Registro de elementos', () => {
  it('desde el inventario: registra, confirma, actualiza el inventario y permite ir al detalle', async () => {
    const { user, requests, backend } = setup('/elements?kind=server');
    await user.click(await screen.findByRole('link', { name: 'Registrar elemento' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Registrar elemento' })).toBeInTheDocument();
    expect(nameField()).toHaveFocus();

    await user.type(nameField(), '  FW-EDGE-01 ');
    await user.selectOptions(kindField(), 'firewall');
    await user.type(descriptionField(), ' Cortafuegos perimetral ');
    await user.click(screen.getByRole('button', { name: 'Registrar elemento' }));

    expect(await screen.findByText('«FW-EDGE-01» se ha registrado.')).toBeInTheDocument();
    // Cuerpo normalizado; sin id, status ni fechas; opcional vacío omitido.
    expect(requests('POST', '/api/elements').map((r) => r.body)).toEqual([{ name: 'FW-EDGE-01', kind: 'firewall', description: 'Cortafuegos perimetral' }]);
    const created = backend.items[0];

    // Detalle desde la caché de la mutación: sin otra petición GET del elemento.
    await user.click(screen.getByRole('link', { name: 'Ver detalle' }));
    expect(await screen.findByRole('heading', { level: 1, name: /FW-EDGE-01/ })).toBeInTheDocument();
    expect(requests('GET', `/api/elements/${created.id}`)).toHaveLength(0);

    // El inventario se volvió a consultar (invalidación) y conserva los filtros.
    const listCallsBefore = requests('GET', '/api/elements').length;
    await user.click(screen.getByRole('link', { name: 'Volver a elementos' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/elements?kind=server');
    await waitFor(() => expect(requests('GET', '/api/elements').length).toBeGreaterThan(listCallsBefore));
    expect(await screen.findByRole('link', { name: 'FW-EDGE-01' })).toBeInTheDocument();
  });

  it('validación previa: obligatorios marcados, foco en el primero y ninguna petición', async () => {
    const { user, requests } = setup('/elements/new');
    await user.click(await screen.findByRole('button', { name: 'Registrar elemento' }));
    expect(screen.getByText('El nombre es obligatorio.')).toBeInTheDocument();
    expect(screen.getByText('Selecciona un tipo.')).toBeInTheDocument();
    expect(nameField()).toHaveAttribute('aria-invalid', 'true');
    expect(nameField()).toHaveAccessibleDescription('El nombre es obligatorio.');
    expect(nameField()).toHaveFocus();
    expect(requests('POST')).toHaveLength(0);

    await user.type(nameField(), 'A');
    expect(screen.queryByText('El nombre es obligatorio.')).not.toBeInTheDocument();
    expect(nameField()).not.toHaveAttribute('aria-invalid');
  });

  it('solo los tipos del catálogo; sin campos de estado, id ni fechas', async () => {
    setup('/elements/new');
    const options = within(await screen.findByLabelText(/^Tipo/)).getAllByRole('option').map((o) => o.value);
    expect(options).toEqual(['', 'server', 'router', 'switch', 'computer', 'database', 'application', 'service', 'firewall', 'access_point', 'storage', 'other']);
    expect(screen.getAllByRole('textbox').map((t) => t.closest('div').querySelector('label').textContent)).toEqual(['Nombre*', 'Descripción(opcional)', 'Ubicación(opcional)']);
    expect(within(nameField().closest('form')).queryByLabelText(/estado|identificador|fecha/i)).not.toBeInTheDocument();
  });

  it('opcionales en blanco no se envían', async () => {
    const { user, requests } = setup('/elements/new');
    await user.type(await screen.findByLabelText(/^Nombre/), 'SW-01');
    await user.selectOptions(kindField(), 'switch');
    await user.type(locationField(), '   ');
    await user.click(screen.getByRole('button', { name: 'Registrar elemento' }));
    await screen.findByText('«SW-01» se ha registrado.');
    expect(requests('POST')[0].body).toEqual({ name: 'SW-01', kind: 'switch' });
  });

  it('400 del backend: muestra su mensaje y conserva lo escrito', async () => {
    const { user } = setup('/elements/new', {
      routes: { 'POST /api/elements': () => jsonResponse(400, { status: 'error', message: 'Datos del elemento no válidos: kind debe ser uno de: server, router.' }) },
    });
    await user.type(await screen.findByLabelText(/^Nombre/), 'X-01');
    await user.selectOptions(kindField(), 'other');
    await user.type(descriptionField(), 'Texto largo');
    await user.click(screen.getByRole('button', { name: 'Registrar elemento' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo registrar el elemento');
    expect(alert).toHaveTextContent('Datos del elemento no válidos: kind debe ser uno de: server, router.');
    expect(nameField()).toHaveValue('X-01');
    expect(kindField()).toHaveValue('other');
    expect(descriptionField()).toHaveValue('Texto largo');
    expect(screen.getByRole('button', { name: 'Registrar elemento' })).toBeEnabled();
  });

  it('otros errores del backend (409 genérico, 503 de la cola): mensaje público sin perder datos', async () => {
    let response = jsonResponse(409, { status: 'error', message: 'Conflicto de prueba.' });
    const { user } = setup('/elements/new', { routes: { 'POST /api/elements': () => response } });
    await user.type(await screen.findByLabelText(/^Nombre/), 'X-01');
    await user.selectOptions(kindField(), 'other');
    await user.click(screen.getByRole('button', { name: 'Registrar elemento' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Conflicto de prueba.');

    response = jsonResponse(503, { status: 'error', code: 'WRITE_QUEUE_FULL', message: 'El sistema está procesando demasiadas operaciones. Inténtelo nuevamente.' });
    await user.click(screen.getByRole('button', { name: 'Registrar elemento' }));
    expect(await screen.findByText('El sistema está procesando demasiadas operaciones. Inténtelo nuevamente.')).toBeInTheDocument();
    expect(nameField()).toHaveValue('X-01');
  });

  it('sin respuesta del backend: resultado no confirmado (no un fallo), aviso de duplicado y sin reintento', async () => {
    const { user, requests } = setup('/elements/new', { routes: { 'POST /api/elements': () => { throw new TypeError('Failed to fetch'); } } });
    await user.type(await screen.findByLabelText(/^Nombre/), 'X-01');
    await user.selectOptions(kindField(), 'other');
    await user.click(screen.getByRole('button', { name: 'Registrar elemento' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo confirmar el registro');
    expect(alert).toHaveTextContent('pudo haberse aplicado');
    expect(alert).toHaveTextContent('habrá dos elementos');
    expect(alert).not.toHaveTextContent('No se pudo registrar el elemento');
    expect(nameField()).toHaveValue('X-01');
    expect(requests('POST')).toHaveLength(1);
  });

  it('envíos duplicados: un solo POST aunque se pulse varias veces; controles bloqueados mientras tanto', async () => {
    const gate = deferred();
    const { user, requests, backend } = setup('/elements/new', {
      routes: { 'POST /api/elements': async (url, init) => { await gate.promise; return backend.handler(url, init); } },
    });
    await user.type(await screen.findByLabelText(/^Nombre/), 'X-01');
    await user.selectOptions(kindField(), 'other');
    const submit = screen.getByRole('button', { name: 'Registrar elemento' });
    await user.click(submit);
    await user.click(submit);
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('button', { name: 'Registrando…' })).toBeDisabled();
    expect(nameField()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    expect(requests('POST')).toHaveLength(1);

    gate.resolve();
    await screen.findByText('«X-01» se ha registrado.');
    expect(requests('POST')).toHaveLength(1);
  });

  it('«Registrar otro» vuelve a un formulario vacío', async () => {
    const { user } = setup('/elements/new');
    await user.type(await screen.findByLabelText(/^Nombre/), 'X-01');
    await user.selectOptions(kindField(), 'other');
    await user.click(screen.getByRole('button', { name: 'Registrar elemento' }));
    await user.click(await screen.findByRole('button', { name: 'Registrar otro' }));
    expect(nameField()).toHaveValue('');
    expect(kindField()).toHaveValue('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('Cambios sin guardar', () => {
  it('cancelar sin cambios vuelve al inventario sin preguntar', async () => {
    const { user } = setup('/elements/new', { state: { fromSearch: '?status=active' } });
    await user.click(await screen.findByRole('button', { name: 'Cancelar' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/elements?status=active');
  });

  it('cancelar con cambios pide confirmación; «Seguir editando» conserva los datos', async () => {
    const { user } = setup('/elements/new');
    await user.type(await screen.findByLabelText(/^Nombre/), 'Borrador');
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    const dialog = screen.getByRole('alertdialog', { name: '¿Descartar los cambios?' });
    await user.click(within(dialog).getByRole('button', { name: 'Seguir editando' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(nameField()).toHaveValue('Borrador');
    expect(screen.getByTestId('location')).toHaveTextContent('/elements/new');

    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Descartar cambios' }));
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/elements$/);
  });

  it('navegar con cambios (menú lateral) se bloquea hasta confirmar', async () => {
    const { user } = setup('/elements/new');
    await user.type(await screen.findByLabelText(/^Nombre/), 'Borrador');
    const nav = screen.getByRole('navigation', { name: 'Navegación principal' });
    await user.click(within(nav).getByRole('link', { name: /Panel/ }));

    const dialog = await screen.findByRole('alertdialog', { name: '¿Salir sin guardar?' });
    expect(screen.getByTestId('location')).toHaveTextContent('/elements/new');
    await user.click(within(dialog).getByRole('button', { name: 'Seguir editando' }));
    expect(nameField()).toHaveValue('Borrador');

    await user.click(within(nav).getByRole('link', { name: /Panel/ }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Salir sin guardar' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/));
  });

  it('cerrar o recargar la pestaña con cambios: aviso del navegador (beforeunload)', async () => {
    const { user } = setup('/elements/new');
    const unloadEvent = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await screen.findByLabelText(/^Nombre/);
    expect(unloadEvent()).toBe(false);
    await user.type(nameField(), 'Borrador');
    expect(unloadEvent()).toBe(true);
  });

  it('tras registrar, salir no pide confirmación', async () => {
    const { user } = setup('/elements/new');
    await user.type(await screen.findByLabelText(/^Nombre/), 'X-01');
    await user.selectOptions(kindField(), 'other');
    await user.click(screen.getByRole('button', { name: 'Registrar elemento' }));
    await user.click(await screen.findByRole('link', { name: 'Ir al inventario' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/elements$/);
  });
});

describe('Edición', () => {
  it('guarda solo los cambios, vuelve al modo visualización y actualiza detalle e inventario', async () => {
    const { user, requests } = setup(`/elements/${SRV.id}`);
    await user.click(await screen.findByRole('button', { name: 'Editar' }));
    expect(nameField()).toHaveValue('SRV-WEB-01');
    expect(kindField()).toHaveValue('server');
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled();
    expect(screen.getByText('No hay cambios que guardar.')).toBeInTheDocument();

    await user.clear(nameField());
    await user.type(nameField(), 'SRV-WEB-02');
    await user.clear(locationField());
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    expect(await screen.findByText('Cambios guardados.')).toBeInTheDocument();
    expect(requests('PATCH').map((r) => [r.url.pathname, r.body])).toEqual([[`/api/elements/${SRV.id}`, { name: 'SRV-WEB-02', location: null }]]);
    expect(screen.getByRole('heading', { level: 1, name: /SRV-WEB-02/ })).toBeInTheDocument();
    const props = screen.getByRole('region', { name: 'Propiedades del elemento' });
    expect(within(props).getByText('Servidor web')).toBeInTheDocument();
    expect(within(props).queryByText('Rack 3')).not.toBeInTheDocument();

    const listCalls = requests('GET', '/api/elements').length;
    await user.click(screen.getByRole('link', { name: 'Volver a elementos' }));
    expect(await screen.findByRole('link', { name: 'SRV-WEB-02' })).toBeInTheDocument();
    expect(requests('GET', '/api/elements').length).toBeGreaterThan(listCalls);
  });

  it('cancelar sin cambios vuelve a visualización; con cambios pide confirmación', async () => {
    const { user, requests } = setup(`/elements/${SRV.id}`);
    await user.click(await screen.findByRole('button', { name: 'Editar' }));
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.getByRole('region', { name: 'Propiedades del elemento' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Editar' }));
    await user.type(descriptionField(), ' extra');
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Descartar cambios' }));
    expect(within(screen.getByRole('region', { name: 'Propiedades del elemento' })).getByText('Servidor web')).toBeInTheDocument();
    expect(requests('PATCH')).toHaveLength(0);
  });

  it('validación: nombre vacío no se envía', async () => {
    const { user, requests } = setup(`/elements/${SRV.id}`);
    await user.click(await screen.findByRole('button', { name: 'Editar' }));
    await user.clear(nameField());
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(screen.getByText('El nombre es obligatorio.')).toBeInTheDocument();
    expect(requests('PATCH')).toHaveLength(0);
  });

  it('error del backend: mensaje, datos conservados y edición abierta', async () => {
    const { user } = setup(`/elements/${SRV.id}`, {
      routes: { [`PATCH /api/elements/${SRV.id}`]: () => jsonResponse(400, { status: 'error', message: 'Datos del elemento no válidos: name no puede estar vacío.' }) },
    });
    await user.click(await screen.findByRole('button', { name: 'Editar' }));
    await user.type(locationField(), ' B');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Datos del elemento no válidos: name no puede estar vacío.');
    expect(locationField()).toHaveValue('Rack 3 B');
    expect(screen.getByRole('region', { name: 'Editar elemento' })).toBeInTheDocument();
  });

  it('404 al guardar: se vuelve a consultar el detalle', async () => {
    const { user, requests, backend } = setup(`/elements/${SRV.id}`, {
      routes: { [`PATCH /api/elements/${SRV.id}`]: () => jsonResponse(404, { status: 'error', message: 'Elemento no encontrado.' }) },
    });
    await user.click(await screen.findByRole('button', { name: 'Editar' }));
    await user.type(locationField(), ' B');
    backend.items.splice(0, 1); // ya no existe en el backend
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(requests('GET', `/api/elements/${SRV.id}`)).toHaveLength(2));
    expect(await screen.findByText('Elemento no encontrado', { selector: 'p' })).toBeInTheDocument();
  });

  it('sin respuesta al guardar: no confirmado, edición abierta, sin reintento y detalle releído', async () => {
    const { user, requests } = setup(`/elements/${SRV.id}`, {
      routes: { [`PATCH /api/elements/${SRV.id}`]: () => { throw new TypeError('Failed to fetch'); } },
    });
    await user.click(await screen.findByRole('button', { name: 'Editar' }));
    await user.type(locationField(), ' B');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo confirmar si los cambios se guardaron');
    expect(alert).toHaveTextContent('pudo haberse aplicado');
    expect(locationField()).toHaveValue('Rack 3 B');
    expect(requests('PATCH')).toHaveLength(1);
    await waitFor(() => expect(requests('GET', `/api/elements/${SRV.id}`)).toHaveLength(2));
  });

  it('guardado en curso: indicador, controles bloqueados y un solo PATCH', async () => {
    const gate = deferred();
    const { user, requests, backend } = setup(`/elements/${SRV.id}`, {
      routes: { [`PATCH /api/elements/${SRV.id}`]: async (url, init) => { await gate.promise; return backend.handler(url, init); } },
    });
    await user.click(await screen.findByRole('button', { name: 'Editar' }));
    await user.type(nameField(), 'X');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByRole('button', { name: 'Guardando…' })).toBeDisabled();
    expect(nameField()).toBeDisabled();
    await user.keyboard('{Enter}');
    gate.resolve();
    await screen.findByText('Cambios guardados.');
    expect(requests('PATCH')).toHaveLength(1);
  });

  it('elemento inactivo: se puede editar y el PATCH no incluye status', async () => {
    const { user, requests } = setup(`/elements/${DB.id}`);
    await user.click(await screen.findByRole('button', { name: 'Editar' }));
    expect(screen.getByText('El elemento está inactivo. Editarlo no cambia su estado.')).toBeInTheDocument();
    await user.selectOptions(kindField(), 'storage');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await screen.findByText('Cambios guardados.');
    expect(requests('PATCH')[0].body).toEqual({ kind: 'storage' });
    expect(within(screen.getByRole('heading', { level: 1 })).getByText('Inactivo')).toBeInTheDocument();
  });

  it('«Editar» desde el inventario abre el detalle en modo edición conservando los filtros', async () => {
    const { user } = setup('/elements?status=active');
    await user.click(await screen.findByRole('link', { name: 'Editar SRV-WEB-01' }));
    expect(await screen.findByRole('region', { name: 'Editar elemento' })).toBeInTheDocument();
    expect(nameField()).toHaveValue('SRV-WEB-01');
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    await user.click(screen.getByRole('link', { name: 'Volver a elementos' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/elements?status=active');
  });
});

describe('Ciclo de vida', () => {
  it('desactivar pide confirmación; cancelar no envía nada', async () => {
    const { user, requests } = setup(`/elements/${SRV.id}`);
    await user.click(await screen.findByRole('button', { name: 'Desactivar' }));
    const dialog = screen.getByRole('alertdialog', { name: '¿Desactivar el elemento?' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveTextContent('SRV-WEB-01');
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(requests('POST')).toHaveLength(0);
  });

  it('desactivar: una sola petición, indicador de proceso y estado visible actualizado', async () => {
    const gate = deferred();
    const { user, requests, backend } = setup(`/elements/${SRV.id}`, {
      routes: { [`POST /api/elements/${SRV.id}/deactivate`]: async (url, init) => { await gate.promise; return backend.handler(url, init); } },
    });
    await user.click(await screen.findByRole('button', { name: 'Desactivar' }));
    const dialog = screen.getByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Desactivar' }));
    expect(within(dialog).getByRole('button', { name: 'Desactivando…' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(requests('POST')).toHaveLength(1);
    expect(requests('POST')[0].body).toBeUndefined();

    gate.resolve();
    expect(await screen.findByText('«SRV-WEB-01» se ha desactivado.')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(within(screen.getByRole('heading', { level: 1 })).getByText('Inactivo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reactivar' })).toBeInTheDocument();
  });

  it('las advertencias del backend se muestran (PENDING_INCIDENTS)', async () => {
    const warning = { code: 'PENDING_INCIDENTS', count: 2, message: 'El elemento tiene 2 incidentes abiertos o en progreso asociados. La desactivación no los modifica.' };
    const { user } = setup(`/elements/${SRV.id}`, {
      routes: { [`POST /api/elements/${SRV.id}/deactivate`]: () => jsonResponse(200, { status: 'ok', data: { ...SRV, status: 'inactive' }, warnings: [warning] }) },
    });
    await user.click(await screen.findByRole('button', { name: 'Desactivar' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Desactivar' }));
    const status = await screen.findByText('«SRV-WEB-01» se ha desactivado.');
    expect(status.closest('[role="status"]')).toHaveTextContent(warning.message);
  });

  it('reactivar: sin confirmación, con la advertencia RETAINED_RELATIONSHIPS', async () => {
    const warning = { code: 'RETAINED_RELATIONSHIPS', counts: { dependsOnOutgoing: 1, dependsOnIncoming: 0, connectedTo: 2 }, message: 'El elemento conserva 3 relaciones (DEPENDS_ON y CONNECTED_TO).' };
    const { user, requests } = setup(`/elements/${DB.id}`, {
      routes: { [`POST /api/elements/${DB.id}/reactivate`]: () => jsonResponse(200, { status: 'ok', data: { ...DB, status: 'active' }, warnings: [warning] }) },
    });
    await user.click(await screen.findByRole('button', { name: 'Reactivar' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(await screen.findByText('«DB-CORE» se ha reactivado.')).toBeInTheDocument();
    expect(screen.getByText(warning.message)).toBeInTheDocument();
    expect(requests('POST').map((r) => r.url.pathname)).toEqual([`/api/elements/${DB.id}/reactivate`]);
    expect(screen.getByRole('button', { name: 'Desactivar' })).toBeInTheDocument();
  });

  it('409: mensaje del backend y se vuelve a consultar el estado real', async () => {
    // El detalle está desactualizado: el backend ya lo tiene inactivo.
    const { user, requests, backend } = setup(`/elements/${SRV.id}`);
    await screen.findByRole('button', { name: 'Desactivar' });
    backend.items[0].status = 'inactive';
    await user.click(screen.getByRole('button', { name: 'Desactivar' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Desactivar' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo desactivar «SRV-WEB-01».');
    expect(alert).toHaveTextContent('El elemento ya está inactivo.');
    expect(alert).toHaveTextContent('Se ha vuelto a consultar el estado actual del elemento.');
    await waitFor(() => expect(requests('GET', `/api/elements/${SRV.id}`)).toHaveLength(2));
    expect(await screen.findByRole('button', { name: 'Reactivar' })).toBeInTheDocument();
  });

  it('sin respuesta: no se presenta como fallo ni el estado releído como definitivo; sin reintento', async () => {
    const { user, requests } = setup(`/elements/${SRV.id}`, {
      routes: { [`POST /api/elements/${SRV.id}/deactivate`]: () => { throw new TypeError('Failed to fetch'); } },
    });
    await user.click(await screen.findByRole('button', { name: 'Desactivar' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Desactivar' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo confirmar la desactivación de «SRV-WEB-01».');
    expect(alert).toHaveTextContent('pudo haberse aplicado');
    expect(alert).toHaveTextContent('puede no reflejar todavía esta operación');
    expect(alert).not.toHaveTextContent('No se pudo desactivar');
    expect(requests('POST')).toHaveLength(1);
    // Reconciliación: se vuelve a leer el detalle del backend.
    await waitFor(() => expect(requests('GET', `/api/elements/${SRV.id}`)).toHaveLength(2));
  });

  it('desde el inventario: confirmación, fila actualizada y acciones bloqueadas mientras tanto', async () => {
    const gate = deferred();
    const { user, requests, backend } = setup('/elements', {
      routes: { [`POST /api/elements/${SRV.id}/deactivate`]: async (url, init) => { await gate.promise; return backend.handler(url, init); } },
    });
    await user.click(await screen.findByRole('button', { name: 'Desactivar SRV-WEB-01' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Desactivar' }));
    expect(screen.getByRole('button', { name: 'Reactivar DB-CORE' })).toBeDisabled();

    gate.resolve();
    expect(await screen.findByText('«SRV-WEB-01» se ha desactivado.')).toBeInTheDocument();
    const row = (await screen.findByRole('button', { name: 'Reactivar SRV-WEB-01' })).closest('tr');
    expect(within(row).getByText('Inactivo')).toBeInTheDocument();
    expect(requests('POST')).toHaveLength(1);
  });
});

describe('Accesibilidad del diálogo y del formulario', () => {
  it('Escape cierra el diálogo y el foco vuelve al botón que lo abrió', async () => {
    const { user } = setup(`/elements/${SRV.id}`);
    const trigger = await screen.findByRole('button', { name: 'Desactivar' });
    await user.click(trigger);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('el foco circula dentro del diálogo con Tab', async () => {
    const { user } = setup(`/elements/${SRV.id}`);
    await user.click(await screen.findByRole('button', { name: 'Desactivar' }));
    const dialog = screen.getByRole('alertdialog');
    const [cancel, confirm] = within(dialog).getAllByRole('button');
    expect(cancel).toHaveFocus();
    await user.tab();
    expect(confirm).toHaveFocus();
    await user.tab();
    expect(cancel).toHaveFocus();
    await user.tab({ shift: true });
    expect(confirm).toHaveFocus();
  });

  it('campos con etiqueta, obligatorios marcados y descripción del modo edición', async () => {
    const { user } = setup(`/elements/${SRV.id}`);
    await user.click(await screen.findByRole('button', { name: 'Editar' }));
    expect(nameField()).toBeRequired();
    expect(kindField()).toBeRequired();
    expect(descriptionField()).not.toBeRequired();
    expect(locationField()).toHaveAccessibleDescription('Déjalo vacío para eliminar la ubicación.');
  });
});
