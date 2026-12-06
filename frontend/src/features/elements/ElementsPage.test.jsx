import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { element, jsonResponse, listBody, renderApp } from '../../test/utils.jsx';

const elementsCalls = (fetchMock) => fetchMock.urls().filter((u) => u.pathname === '/api/elements');
const lastElementsQuery = (fetchMock) => Object.fromEntries(elementsCalls(fetchMock).at(-1).searchParams);

const ITEMS = [
  element({ id: '11111111-1111-4111-8111-111111111111', name: 'SRV-WEB-01', description: 'Servidor web principal', location: 'CPD Norte' }),
  element({ id: '22222222-2222-4222-8222-222222222222', name: 'DB-CORE', kind: 'database', status: 'inactive' }),
];

describe('Explorador de elementos', () => {
  it('muestra esqueletos y después la tabla con los datos de la API', async () => {
    renderApp('/elements', { routes: { '/api/elements': () => jsonResponse(200, listBody(ITEMS)) } });
    expect(screen.getAllByTestId('skeleton-row').length).toBeGreaterThan(0);

    await screen.findByRole('link', { name: 'SRV-WEB-01' });
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(rows[1]).getByRole('link', { name: 'SRV-WEB-01' })).toHaveAttribute('href', '/elements/11111111-1111-4111-8111-111111111111');
    expect(within(rows[1]).getByText('Servidor')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Activo')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Servidor web principal')).toBeInTheDocument();
    expect(within(rows[1]).getByText('CPD Norte')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Base de datos')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Inactivo')).toBeInTheDocument();
    // Campos opcionales omitidos por la API: guion, no texto inventado.
    expect(within(rows[2]).getAllByText('—').length).toBe(2);
    expect(screen.getByText('Mostrando 1–2 de 2')).toBeInTheDocument();
  });

  it('primera petición: solo page y limit predeterminados con el orden predeterminado', async () => {
    const { fetchMock } = renderApp('/elements', { routes: { '/api/elements': () => jsonResponse(200, listBody(ITEMS)) } });
    await screen.findByRole('table');
    expect(lastElementsQuery(fetchMock)).toEqual({ page: '1', limit: '20', sortBy: 'createdAt', sortOrder: 'desc' });
  });

  it('la URL inválida se sanea: nunca se envían parámetros que el backend rechazaría', async () => {
    const { fetchMock } = renderApp('/elements?page=0&limit=500&kind=SERVER&foo=1&sortBy=id', {
      routes: { '/api/elements': () => jsonResponse(200, listBody(ITEMS)) },
    });
    await screen.findByRole('table');
    expect(lastElementsQuery(fetchMock)).toEqual({ page: '1', limit: '20', sortBy: 'createdAt', sortOrder: 'desc' });
  });

  it('filtros de tipo y estado: actualizan la URL, la petición y vuelven a la página 1', async () => {
    const user = userEvent.setup();
    const { fetchMock } = renderApp('/elements?page=2', {
      routes: { '/api/elements': () => jsonResponse(200, listBody(ITEMS, { total: 40, page: 2 })) },
    });
    await screen.findByRole('table');

    await user.selectOptions(screen.getByLabelText('Tipo'), 'database');
    await waitFor(() => expect(lastElementsQuery(fetchMock)).toMatchObject({ kind: 'database', page: '1' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/elements?kind=database');

    await user.selectOptions(screen.getByLabelText('Estado'), 'inactive');
    await waitFor(() => expect(lastElementsQuery(fetchMock)).toMatchObject({ kind: 'database', status: 'inactive' }));
  });

  it('búsqueda con espera: una sola petición con el texto recortado', async () => {
    const user = userEvent.setup();
    const { fetchMock } = renderApp('/elements', { routes: { '/api/elements': () => jsonResponse(200, listBody(ITEMS)) } });
    await screen.findByRole('table');
    const before = elementsCalls(fetchMock).length;

    const input = screen.getByLabelText('Buscar por nombre');
    expect(input).toHaveAttribute('maxLength', '100');
    await user.type(input, '  web ');
    await waitFor(() => expect(lastElementsQuery(fetchMock)).toMatchObject({ search: 'web' }));
    expect(elementsCalls(fetchMock).length).toBe(before + 1);
    expect(screen.getByTestId('location')).toHaveTextContent('/elements?search=web');
  });

  it('orden: cambiar el campo aplica su sentido predeterminado', async () => {
    const user = userEvent.setup();
    const { fetchMock } = renderApp('/elements', { routes: { '/api/elements': () => jsonResponse(200, listBody(ITEMS)) } });
    await screen.findByRole('table');
    await user.selectOptions(screen.getByLabelText('Ordenar por'), 'name');
    await waitFor(() => expect(lastElementsQuery(fetchMock)).toMatchObject({ sortBy: 'name', sortOrder: 'asc' }));
    await user.selectOptions(screen.getByLabelText('Sentido'), 'desc');
    await waitFor(() => expect(lastElementsQuery(fetchMock)).toMatchObject({ sortBy: 'name', sortOrder: 'desc' }));
  });

  it('paginación: botones según hasNextPage/hasPreviousPage y petición de la página siguiente', async () => {
    const user = userEvent.setup();
    const { fetchMock } = renderApp('/elements?limit=10', {
      routes: {
        '/api/elements': (url) => {
          const page = Number(url.searchParams.get('page'));
          return jsonResponse(200, listBody(ITEMS, { page, limit: 10, total: 25 }));
        },
      },
    });
    await screen.findByText('Página 1 de 3');
    expect(screen.getByRole('button', { name: 'Página anterior' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Página siguiente' }));
    await screen.findByText('Página 2 de 3');
    expect(lastElementsQuery(fetchMock)).toMatchObject({ page: '2', limit: '10' });
    expect(screen.getByText('Mostrando 11–12 de 25')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Página anterior' })).toBeEnabled();
  });

  it('tamaño de página: solo valores admitidos y vuelve a la página 1', async () => {
    const user = userEvent.setup();
    const { fetchMock } = renderApp('/elements?page=3', { routes: { '/api/elements': () => jsonResponse(200, listBody(ITEMS, { page: 3, total: 60 })) } });
    await screen.findByRole('table');
    const options = within(screen.getByLabelText('Por página')).getAllByRole('option').map((o) => o.value);
    expect(options).toEqual(['10', '20', '50', '100']);
    await user.selectOptions(screen.getByLabelText('Por página'), '50');
    await waitFor(() => expect(lastElementsQuery(fetchMock)).toMatchObject({ limit: '50', page: '1' }));
  });

  it('sin elementos y sin filtros: estado vacío sin datos inventados', async () => {
    renderApp('/elements', { routes: { '/api/elements': () => jsonResponse(200, listBody([])) } });
    expect(await screen.findByText('Todavía no hay elementos registrados')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('sin coincidencias con filtros: ofrece limpiar los filtros', async () => {
    const user = userEvent.setup();
    const { fetchMock } = renderApp('/elements?kind=router', { routes: { '/api/elements': () => jsonResponse(200, listBody([])) } });
    expect(await screen.findByText('Ningún elemento coincide con los filtros')).toBeInTheDocument();
    await user.click(within(screen.getByText('Ningún elemento coincide con los filtros').parentElement).getByRole('button', { name: 'Limpiar filtros' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/elements$/));
    expect(lastElementsQuery(fetchMock).kind).toBeUndefined();
  });

  it('página fuera de rango (200 con data vacía): ofrece volver a la primera página', async () => {
    const user = userEvent.setup();
    renderApp('/elements?page=9', {
      routes: {
        '/api/elements': (url) => {
          const page = Number(url.searchParams.get('page'));
          return jsonResponse(200, listBody(page === 9 ? [] : ITEMS, { page, total: 2 }));
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Ir a la primera página' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });

  it('error de conexión: mensaje y reintento que recupera los datos', async () => {
    const user = userEvent.setup();
    let fail = true;
    renderApp('/elements', {
      routes: {
        '/api/elements': () => {
          if (fail) throw new TypeError('Failed to fetch');
          return jsonResponse(200, listBody(ITEMS));
        },
      },
    });
    expect(await screen.findByText('No se pudo conectar con el backend. Comprueba que está en ejecución.')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('error 400 del backend: muestra su mensaje público', async () => {
    renderApp('/elements', {
      routes: { '/api/elements': () => jsonResponse(400, { status: 'error', message: 'Parámetros de consulta no válidos: page debe ser un entero positivo.' }) },
    });
    expect(await screen.findByText('Parámetros de consulta no válidos: page debe ser un entero positivo.')).toBeInTheDocument();
  });

  it('error 500: mensaje genérico, sin detalles internos', async () => {
    renderApp('/elements', { routes: { '/api/elements': () => jsonResponse(500, { status: 'error', message: 'Error interno del servidor.' }) } });
    expect(await screen.findByText('El servidor no pudo completar la operación. Inténtalo de nuevo más tarde.')).toBeInTheDocument();
  });
});

describe('Detalle de elemento', () => {
  const ID = '11111111-1111-4111-8111-111111111111';

  it('navega desde la tabla al detalle (GET /api/elements/:id) y vuelve conservando los filtros', async () => {
    const user = userEvent.setup();
    renderApp('/elements?kind=server', {
      routes: {
        '/api/elements': () => jsonResponse(200, listBody([ITEMS[0]])),
        [`/api/elements/${ID}`]: () => jsonResponse(200, { status: 'ok', data: ITEMS[0] }),
      },
    });
    await user.click(await screen.findByRole('link', { name: 'SRV-WEB-01' }));
    expect(await screen.findByRole('heading', { level: 1, name: /SRV-WEB-01/ })).toBeInTheDocument();
    expect(screen.getByText('CPD Norte')).toBeInTheDocument();
    expect(screen.getByText(ID)).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Volver a elementos' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/elements?kind=server');
  });

  it('404: elemento no encontrado, sin botón de reintento', async () => {
    renderApp(`/elements/${ID}`, {
      routes: { [`/api/elements/${ID}`]: () => jsonResponse(404, { status: 'error', message: 'Elemento no encontrado.' }) },
    });
    expect(await screen.findByText('Elemento no encontrado.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
  });

  it('id no UUID: muestra el 400 del backend', async () => {
    renderApp('/elements/abc', {
      routes: { '/api/elements/abc': () => jsonResponse(400, { status: 'error', message: 'El identificador del elemento no es un UUID válido.' }) },
    });
    expect(await screen.findByText('El identificador del elemento no es un UUID válido.')).toBeInTheDocument();
  });
});
