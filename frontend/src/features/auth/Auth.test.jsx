import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { browser } from '../../services/browser.js';
import { jsonResponse, listBody, renderApp, TEST_USER } from '../../test/utils.jsx';
import { loginUrl, safeReturnTo } from './returnTo.js';
import { SESSION_QUERY_KEY } from './session.js';

const UNAUTHENTICATED = () => jsonResponse(401, { status: 'error', code: 'UNAUTHENTICATED', message: 'Sesión no válida o caducada. Inicie sesión de nuevo.' });
const location = () => screen.getByTestId('location');
const loginLink = () => screen.getByRole('link', { name: 'Iniciar sesión' });
const meCalls = (fetchMock) => fetchMock.urls().filter((u) => u.pathname === '/api/me').length;
const protectedCalls = (fetchMock) => fetchMock.urls().filter((u) => u.pathname !== '/api/me' && u.pathname !== '/api/health');

describe('estado de sesión al cargar', () => {
  it('muestra «Comprobando la sesión…» mientras responde /api/me y después la página', async () => {
    let release;
    const pending = new Promise((r) => { release = r; });
    renderApp('/', { session: 'fetch', routes: { '/api/me': async () => { await pending; return jsonResponse(200, { status: 'ok', data: TEST_USER }); } } });
    expect(screen.getByText('Comprobando la sesión…')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Navegación principal' })).not.toBeInTheDocument();
    release();
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
  });

  it('usuario autenticado: nombre y rol en la barra superior; una sola consulta a /api/me, sin sondeo', async () => {
    const { fetchMock } = renderApp('/', { session: 'fetch' });
    expect(await screen.findByText('Ana Admin')).toBeInTheDocument();
    expect(screen.getByText('Administrador')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeInTheDocument();
    expect(meCalls(fetchMock)).toBe(1);
  });

  it('sin sesión: redirige a /login sin pedir datos protegidos', async () => {
    const { fetchMock } = renderApp('/', { session: 'fetch', routes: { '/api/me': UNAUTHENTICATED } });
    expect(await screen.findByRole('heading', { level: 1, name: 'MapaTI' })).toBeInTheDocument();
    expect(location()).toHaveTextContent(/^\/login$/);
    expect(protectedCalls(fetchMock)).toEqual([]);
  });

  it('ruta protegida sin sesión: /login conserva la ruta interna de regreso', async () => {
    renderApp('/incidents?status=open', { session: 'fetch', routes: { '/api/me': UNAUTHENTICATED } });
    await screen.findByRole('link', { name: 'Iniciar sesión' });
    expect(location()).toHaveTextContent('/login?returnTo=%2Fincidents%3Fstatus%3Dopen');
    expect(loginLink()).toHaveAttribute('href', '/auth/login?returnTo=%2Fincidents%3Fstatus%3Dopen');
  });

  it('error al comprobar la sesión (500): aviso con reintento, sin ir a /login', async () => {
    let fail = true;
    renderApp('/', { session: 'fetch', routes: { '/api/me': () => (fail ? jsonResponse(500, { status: 'error', message: 'x' }) : jsonResponse(200, { status: 'ok', data: TEST_USER })) } });
    expect(await screen.findByText('No se pudo comprobar la sesión')).toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
  });
});

describe('pantalla de acceso', () => {
  it('marca, descripción y botón que navega a /auth/login; sin formulario de email ni contraseña', async () => {
    const { container } = renderApp('/login', { session: null });
    expect(screen.getByRole('heading', { level: 1, name: 'MapaTI' })).toBeInTheDocument();
    expect(screen.getByText(/análisis del impacto de incidentes/)).toBeInTheDocument();
    expect(loginLink()).toHaveAttribute('href', '/auth/login');
    expect(container.querySelector('input, form')).toBeNull();
  });

  it.each([
    ['not_configured', 'Inicio de sesión no disponible', /no está configurado/],
    ['not_registered', 'Acceso no autorizado', /no está registrada en MapaTI/],
    ['account_disabled', 'Cuenta desactivada', /está desactivada/],
    ['provider_unavailable', 'Proveedor no disponible', /No se pudo contactar/],
    ['auth_failed', 'No se pudo iniciar sesión', /no es válida o caducó/],
    ['codigo-desconocido', 'No se pudo iniciar sesión', /no es válida o caducó/],
  ])('error %s: mensaje comprensible', (code, title, text) => {
    renderApp(`/login?error=${code}`, { session: null });
    const alert = screen.getByRole('alert');
    expect(within(alert).getByText(title)).toBeInTheDocument();
    expect(within(alert).getByText(text)).toBeInTheDocument();
  });

  it('una ruta de regreso externa o de autenticación se descarta', () => {
    renderApp('/login?returnTo=https%3A%2F%2Fevil.example', { session: null });
    expect(loginLink()).toHaveAttribute('href', '/auth/login');
  });

  it('con sesión ya iniciada, /login lleva a la ruta de regreso', async () => {
    renderApp('/login?returnTo=%2Felements', { routes: { '/api/elements': () => jsonResponse(200, listBody([])) } });
    expect(await screen.findByRole('heading', { level: 1, name: 'Elementos' })).toBeInTheDocument();
    expect(location()).toHaveTextContent(/^\/elements$/);
  });
});

describe('sesión caducada durante el uso (401)', () => {
  it('lleva a /login una sola vez, conserva la ruta y no entra en bucle', async () => {
    const { fetchMock, queryClient } = renderApp('/elements', { routes: { '/api/elements': UNAUTHENTICATED } });
    await screen.findByRole('link', { name: 'Iniciar sesión' });
    expect(location()).toHaveTextContent('/login?returnTo=%2Felements');
    expect(queryClient.getQueryData(SESSION_QUERY_KEY)).toBeNull();
    await new Promise((r) => setTimeout(r, 50));
    expect(location()).toHaveTextContent('/login?returnTo=%2Felements');
    expect(meCalls(fetchMock)).toBe(0);
    expect(fetchMock.urls().filter((u) => u.pathname === '/api/elements').length).toBe(1);
    expect(queryClient.getQueryCache().getAll().map((q) => q.queryKey[0])).toEqual(['auth']);
  });

  it('una mutación que recibe 401 no se reintenta', async () => {
    const user = userEvent.setup();
    const { fetchMock } = renderApp('/elements/new', { routes: { 'POST /api/elements': UNAUTHENTICATED } });
    await user.type(await screen.findByLabelText(/^Nombre/), 'SRV-01');
    await user.selectOptions(screen.getByLabelText(/^Tipo/), 'server');
    await user.click(screen.getByRole('button', { name: 'Registrar elemento' }));
    await screen.findByRole('link', { name: 'Iniciar sesión' });
    expect(fetchMock.requests().filter((r) => r.method === 'POST').length).toBe(1);
  });
});

describe('cerrar sesión', () => {
  it('POST /auth/logout, caché vacía y navegación a la URL de cierre del proveedor', async () => {
    const assign = vi.spyOn(browser, 'assign').mockImplementation(() => {});
    const user = userEvent.setup();
    const { fetchMock, queryClient } = renderApp('/', {
      routes: { 'POST /auth/logout': () => jsonResponse(200, { status: 'ok', data: { logoutUrl: 'https://tenant.example.test/oidc/logout?client_id=x' } }) },
    });
    await screen.findByText('mapati-backend');
    await user.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://tenant.example.test/oidc/logout?client_id=x'));
    expect(fetchMock.requests().filter((r) => r.method === 'POST').map((r) => r.url.pathname)).toEqual(['/auth/logout']);
    expect(queryClient.getQueryData(SESSION_QUERY_KEY)).toBeNull();
    expect(queryClient.getQueryCache().getAll().map((q) => q.queryKey[0])).toEqual(['auth']);
    expect(screen.queryByText('mapati-backend')).not.toBeInTheDocument();
  });

  it('sin URL del proveedor: va a /login sin datos anteriores visibles', async () => {
    const user = userEvent.setup();
    renderApp('/', { routes: { 'POST /auth/logout': () => jsonResponse(200, { status: 'ok', data: { logoutUrl: null } }) } });
    await screen.findByText('mapati-backend');
    await user.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(await screen.findByRole('link', { name: 'Iniciar sesión' })).toBeInTheDocument();
    expect(location()).toHaveTextContent(/^\/login$/);
    expect(screen.queryByText('mapati-backend')).not.toBeInTheDocument();
    expect(screen.queryByText('Ana Admin')).not.toBeInTheDocument();
  });

  it('si la petición falla, la sesión se da por cerrada en el navegador igualmente', async () => {
    const user = userEvent.setup();
    renderApp('/', { routes: { 'POST /auth/logout': () => { throw new TypeError('Failed to fetch'); } } });
    await screen.findByText('mapati-backend');
    await user.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(await screen.findByRole('link', { name: 'Iniciar sesión' })).toBeInTheDocument();
  });

  it('una URL de cierre que no es https se ignora', async () => {
    const assign = vi.spyOn(browser, 'assign').mockImplementation(() => {});
    const user = userEvent.setup();
    renderApp('/', { routes: { 'POST /auth/logout': () => jsonResponse(200, { status: 'ok', data: { logoutUrl: 'javascript:alert(1)' } }) } });
    await screen.findByText('mapati-backend');
    await user.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    await screen.findByRole('link', { name: 'Iniciar sesión' });
    expect(assign).not.toHaveBeenCalled();
  });
});

describe('almacenamiento del navegador', () => {
  it('no se guarda nada de la sesión en localStorage ni sessionStorage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const user = userEvent.setup();
    renderApp('/', { session: 'fetch', routes: { 'POST /auth/logout': () => jsonResponse(200, { status: 'ok', data: { logoutUrl: null } }) } });
    await screen.findByText('Ana Admin');
    await user.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    await screen.findByRole('link', { name: 'Iniciar sesión' });
    expect(setItem).not.toHaveBeenCalled();
  });
});

describe('safeReturnTo y loginUrl', () => {
  it('acepta rutas internas y descarta destinos externos o de autenticación', () => {
    expect(safeReturnTo('/elements?x=1')).toBe('/elements?x=1');
    for (const bad of [null, '', 'elements', '//evil.example', '/\\evil', 'https://evil.example', '/login', '/auth/login', '/api/me', '/x\n', `/${'a'.repeat(600)}`]) {
      expect(safeReturnTo(bad)).toBe('/');
    }
    expect(loginUrl('/elements')).toBe('/auth/login?returnTo=%2Felements');
    expect(loginUrl('//evil')).toBe('/auth/login');
  });
});
