import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { createElementsBackend, deferred, element, jsonResponse, renderApp } from '../../test/utils.jsx';
import { impactKeys } from './useImpactAnalysis.js';

/*
 * Pantalla /impact con la aplicación completa y un backend simulado (solo en
 * pruebas) que calcula el impacto con la semántica documentada.
 *
 * Grafo: PORTAL → BD → NAS ← SWITCH (inactivo); API → PORTAL; WEB → NAS.
 */
const NAS = element({ id: '11111111-1111-4111-8111-111111111111', name: 'NAS-01', kind: 'storage' });
const BD = element({ id: '22222222-2222-4222-8222-222222222222', name: 'BD Clientes', kind: 'database' });
const PORTAL = element({ id: '33333333-3333-4333-8333-333333333333', name: 'Portal Web', kind: 'application' });
const API = element({ id: '44444444-4444-4444-8444-444444444444', name: 'API Pedidos', kind: 'service' });
const WEB = element({ id: '55555555-5555-4555-8555-555555555555', name: 'Web Interna', kind: 'application' });
const SWITCH = element({ id: '66666666-6666-4666-8666-666666666666', name: 'Switch viejo', kind: 'switch', status: 'inactive' });
const ALL = [NAS, BD, PORTAL, API, WEB, SWITCH];
const DEPS = [[PORTAL.id, BD.id], [BD.id, NAS.id], [SWITCH.id, NAS.id], [API.id, PORTAL.id], [WEB.id, NAS.id]];

const impactPath = (id) => `/api/elements/${id}/impact`;

function open(path, { elements = ALL, dependencies = DEPS, impactHandler, strict } = {}) {
  const backend = createElementsBackend(elements, { dependencies });
  const routes = { '*': backend.handler };
  if (impactHandler) routes['*'] = (url, init) => (url.pathname.endsWith('/impact') ? impactHandler(url, init, backend) : backend.handler(url, init));
  const user = userEvent.setup();
  const app = renderApp(path, { routes, strict });
  const impactCalls = (id) => app.fetchMock.requests().filter((r) => r.url.pathname === impactPath(id));
  return { ...app, user, backend, impactCalls };
}

const resultRegion = () => screen.getByRole('region', { name: 'Resultado del análisis' });
const runButton = () => screen.getByRole('button', { name: /Analizar impacto|Volver a analizar|Analizando…/ });

async function analyze(user) {
  await user.click(await screen.findByRole('button', { name: 'Analizar impacto' }));
  await screen.findByRole('button', { name: 'Volver a analizar' });
}

const items = (title) => within(screen.getByRole('region', { name: new RegExp(`^${title}`) })).queryAllByRole('listitem');

describe('/impact: selección del elemento', () => {
  it('sin elementId muestra el título, las instrucciones y el selector; no llama al análisis', async () => {
    const { fetchMock } = open('/impact');
    expect(screen.getByRole('heading', { level: 1, name: 'Análisis de impacto' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Elige el elemento que presenta la falla' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: `Seleccionar «NAS-01» (${NAS.id})` })).toBeInTheDocument();
    expect(fetchMock.requests().some((r) => r.url.pathname.endsWith('/impact'))).toBe(false);
  });

  it('el selector busca por nombre, filtra por tipo y estado, muestra el UUID y no descarga todo el inventario', async () => {
    const twin = element({ id: '77777777-7777-4777-8777-777777777777', name: 'NAS-01', kind: 'storage', status: 'inactive' });
    const { user, fetchMock } = open('/impact', { elements: [...ALL, twin] });
    await screen.findByRole('button', { name: `Seleccionar «NAS-01» (${NAS.id})` });
    // Nombres repetidos: se distinguen por el identificador.
    expect(screen.getByRole('button', { name: `Seleccionar «NAS-01» (${twin.id})` })).toBeInTheDocument();
    expect(screen.getByText(twin.id)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Estado'), 'inactive');
    await waitFor(() => expect(screen.queryByRole('button', { name: `Seleccionar «NAS-01» (${NAS.id})` })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: `Seleccionar «NAS-01» (${twin.id})` })).toBeInTheDocument();
    // El filtro de tipo se envía al backend (el doble de pruebas no lo aplica: se comprueba la petición).
    await user.selectOptions(screen.getByLabelText('Tipo'), 'switch');
    await waitFor(() => expect(fetchMock.requests().some((r) => r.url.searchParams.get('kind') === 'switch')).toBe(true));

    await user.selectOptions(screen.getByLabelText('Tipo'), '');
    await user.selectOptions(screen.getByLabelText('Estado'), '');
    await user.type(screen.getByLabelText('Buscar elemento'), 'portal');
    await screen.findByText('1 elemento encontrado.');
    const lists = fetchMock.requests().filter((r) => r.url.pathname === '/api/elements');
    const last = lists.at(-1).url.searchParams;
    expect(Object.fromEntries(last)).toEqual({ page: '1', limit: '20', search: 'portal', sortBy: 'name', sortOrder: 'asc' });
    expect(lists.some((r) => r.url.searchParams.get('kind') === 'switch' && r.url.searchParams.get('status') === 'inactive')).toBe(true);
    expect(lists.every((r) => r.url.searchParams.get('limit') === '20')).toBe(true);
  });

  it('elegir un elemento lleva a /impact?elementId=… y muestra sus datos SIN ejecutar el análisis', async () => {
    const { user, impactCalls } = open('/impact');
    await user.click(await screen.findByRole('button', { name: `Seleccionar «NAS-01» (${NAS.id})` }));
    expect(screen.getByTestId('location')).toHaveTextContent(`/impact?elementId=${NAS.id}`);
    const card = await screen.findByRole('region', { name: 'Elemento que presenta la falla' });
    expect(within(card).getByText('NAS-01')).toBeInTheDocument();
    expect(within(card).getByText('Almacenamiento')).toBeInTheDocument();
    expect(within(card).getByText('Activo')).toBeInTheDocument();
    expect(within(card).getByText(NAS.id)).toBeInTheDocument();
    expect(within(resultRegion()).getByText('Todavía no se ha ejecutado el análisis')).toBeInTheDocument();
    expect(impactCalls(NAS.id)).toHaveLength(0);
  });

  it('UUID no válido en la URL: error sin peticiones, y opción de elegir otro', async () => {
    const { fetchMock } = open('/impact?elementId=no-es-un-uuid');
    expect(screen.getByRole('alert')).toHaveTextContent('Identificador no válido');
    expect(screen.getByRole('link', { name: 'Elegir otro elemento' })).toHaveAttribute('href', '/impact');
    expect(fetchMock.requests().every((r) => r.url.pathname.startsWith('/api/health'))).toBe(true);
  });

  it('elemento inexistente: 404 del detalle y ninguna llamada al análisis', async () => {
    const missing = '99999999-9999-4999-8999-999999999999';
    const { impactCalls } = open(`/impact?elementId=${missing}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('Elemento no encontrado');
    expect(impactCalls(missing)).toHaveLength(0);
  });
});

describe('/impact: ejecución y resultados', () => {
  it('una sola petición; botón marcado como no disponible y con el foco durante la consulta; resultados directos e indirectos con su profundidad', async () => {
    const gate = deferred();
    const { user, impactCalls } = open(`/impact?elementId=${NAS.id}`, {
      impactHandler: async (url, init, backend) => {
        await gate.promise;
        return backend.handler(url, init);
      },
    });
    const button = await screen.findByRole('button', { name: 'Analizar impacto' });
    await user.click(button);
    expect(await screen.findByRole('button', { name: 'Analizando…' })).toBe(button);
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveFocus();
    expect(resultRegion()).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('impact-announcer')).toHaveTextContent('Analizando el impacto de «NAS-01»…');
    await user.click(button); // ignorado
    await user.keyboard('{Enter}'); // ignorado
    expect(impactCalls(NAS.id)).toHaveLength(1);

    await act(async () => gate.resolve());
    expect(await screen.findByRole('button', { name: 'Volver a analizar' })).toBe(button);
    expect(button).toHaveFocus();
    expect(button).not.toHaveAttribute('aria-disabled');
    expect(impactCalls(NAS.id)).toHaveLength(1);

    const summary = within(resultRegion()).getByRole('group', { name: 'Resumen del análisis' });
    const value = (term) => within(summary).getByText(term).nextElementSibling.textContent;
    expect(value('Elemento analizado')).toBe('NAS-01');
    expect(value('Total de afectados')).toBe('4');
    expect(value('Directos')).toBe('2');
    expect(value('Indirectos')).toBe('2');
    expect(value('Profundidad máxima encontrada')).toBe('3 niveles');
    expect(value('Límite del análisis')).toBe('10 niveles');

    // Orden del backend (depth, name, id). Switch viejo (inactivo) no aparece.
    const direct = items('Impactos directos');
    expect(direct.map((li) => within(li).getByText(/^(BD Clientes|Web Interna)$/).textContent)).toEqual(['BD Clientes', 'Web Interna']);
    expect(within(direct[0]).getByText('Impacto directo')).toBeInTheDocument();
    expect(within(direct[0]).getByText('Nivel 1')).toBeInTheDocument();
    expect(within(direct[0]).getByText('Base de datos')).toBeInTheDocument();
    expect(within(direct[0]).getByText('Estado: Activo')).toBeInTheDocument();
    expect(within(direct[0]).getByText(BD.id)).toBeInTheDocument();
    const indirect = items('Impactos indirectos');
    expect(indirect.map((li) => [li.querySelector('span').textContent, within(li).getByText(/^Nivel/).textContent])).toEqual([
      ['Portal Web', 'Nivel 2'],
      ['API Pedidos', 'Nivel 3'],
    ]);
    expect(within(indirect[0]).getByText('Impacto indirecto')).toBeInTheDocument();
    expect(screen.queryByText('Switch viejo')).not.toBeInTheDocument();
    expect(screen.getByTestId('impact-announcer')).toHaveTextContent('Análisis de impacto de «NAS-01»: 4 elementos afectados (2 directos, 2 indirectos).');
    expect(within(resultRegion()).getByText(/Resultado de la ejecución de las/)).toBeInTheDocument();
  });

  it('navegación: ficha de un afectado y «Visualizar en el mapa» con rootId e impactId', async () => {
    const { user } = open(`/impact?elementId=${NAS.id}`);
    await analyze(user);
    expect(screen.getByRole('link', { name: 'Visualizar en el mapa' })).toHaveAttribute('href', `/relationships?rootId=${NAS.id}&impactId=${NAS.id}`);
    await user.click(screen.getByRole('link', { name: `Abrir la ficha de «Portal Web» (${PORTAL.id})` }));
    expect(screen.getByTestId('location')).toHaveTextContent(`/elements/${PORTAL.id}`);
    expect(await screen.findByRole('heading', { level: 1, name: /Portal Web/ })).toBeInTheDocument();
  });

  it('resultado vacío: análisis ejecutado sin afectados (distinto de no ejecutado)', async () => {
    const { user } = open(`/impact?elementId=${API.id}`);
    await screen.findByText('Todavía no se ha ejecutado el análisis');
    await analyze(user);
    expect(within(resultRegion()).getByText('Ningún elemento depende de «API Pedidos»')).toBeInTheDocument();
    expect(within(resultRegion()).queryByText('Todavía no se ha ejecutado el análisis')).toBeNull();
    const summary = within(resultRegion()).getByRole('group', { name: 'Resumen del análisis' });
    expect(within(summary).getByText('Total de afectados').nextElementSibling).toHaveTextContent('0');
    expect(within(summary).getByText('Profundidad máxima encontrada').nextElementSibling).toHaveTextContent('—');
    expect(screen.getByTestId('impact-announcer')).toHaveTextContent('ningún elemento afectado');
  });

  it('resultado truncado: advertencia visible, límite de 10 niveles y el total como «encontrados»', async () => {
    const T = element({ id: 'a0000000-0000-4000-8000-000000000000', name: 'T', kind: 'server' });
    const chain = Array.from({ length: 11 }, (_, i) => element({ id: `a0000000-0000-4000-8000-0000000000${String(i + 1).padStart(2, '0')}`, name: `C${String(i + 1).padStart(2, '0')}` }));
    const deps = chain.map((c, i) => [c.id, i === 0 ? T.id : chain[i - 1].id]);
    const { user } = open(`/impact?elementId=${T.id}`, { elements: [T, ...chain], dependencies: deps });
    await analyze(user);
    const region = resultRegion();
    const warning = within(region).getByText('Resultado parcial', { selector: 'p' }).closest('[role=status]');
    expect(warning).toHaveTextContent('El análisis es parcial: existen dependientes activos a más de 10 niveles que no aparecen en el resultado.');
    expect(warning).toHaveTextContent('IMPACT_TRUNCATED');
    expect(warning).toHaveTextContent('Solo se enumeran los afectados hasta 10 niveles');
    expect(warning).toHaveTextContent('El servicio no indica cuántos elementos quedaron fuera.');
    const summary = within(region).getByRole('group', { name: 'Resumen del análisis' });
    expect(within(summary).queryByText('Total de afectados')).toBeNull();
    expect(within(summary).getByText('Afectados encontrados').nextElementSibling).toHaveTextContent('10 (resultado parcial)');
    expect(within(summary).getByText('Profundidad máxima encontrada').nextElementSibling).toHaveTextContent('10 niveles');
    expect(items('Impactos indirectos')).toHaveLength(9);
    expect(screen.queryByText('C11')).not.toBeInTheDocument();
    expect(screen.getByTestId('impact-announcer')).toHaveTextContent('Resultado parcial: límite de 10 niveles.');
  });

  it('elemento inactivo: ELEMENT_INACTIVE, sin métricas ni «0 afectados», con acceso a la ficha', async () => {
    const { user } = open(`/impact?elementId=${SWITCH.id}`);
    const card = await screen.findByRole('region', { name: 'Elemento que presenta la falla' });
    expect(within(card).getByText(/el análisis no se ejecutará/)).toBeInTheDocument();
    await analyze(user);
    const region = resultRegion();
    expect(within(region).getByText('No se ejecutó el análisis')).toBeInTheDocument();
    expect(region).toHaveTextContent('No se ejecutó el análisis porque el elemento está inactivo y no forma parte de la infraestructura vigente.');
    expect(region).toHaveTextContent('ELEMENT_INACTIVE');
    expect(within(region).queryByRole('group', { name: 'Resumen del análisis' })).toBeNull();
    expect(within(region).queryByText(/Total de afectados|Ningún elemento depende/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'Visualizar en el mapa' })).toBeNull();
    expect(within(region).getByRole('link', { name: 'Abrir la ficha del elemento' })).toHaveAttribute('href', `/elements/${SWITCH.id}`);
    expect(screen.getByTestId('impact-announcer')).toHaveTextContent('No se ejecutó el análisis de «Switch viejo»: el elemento está inactivo.');
  });

  it('volver a analizar: nueva petición y el resultado nuevo sustituye por completo al anterior', async () => {
    const { user, backend, impactCalls } = open(`/impact?elementId=${NAS.id}`);
    await analyze(user);
    expect(items('Impactos directos')).toHaveLength(2);
    // Cambia el grafo: WEB deja de depender de NAS y aparece un nuevo dependiente directo.
    backend.deps.splice(backend.deps.findIndex(([a]) => a === WEB.id), 1);
    backend.deps.push([SWITCH.id, BD.id]); // inactivo: no cuenta
    await user.click(screen.getByRole('button', { name: 'Volver a analizar' }));
    await waitFor(() => expect(impactCalls(NAS.id)).toHaveLength(2));
    await waitFor(() => expect(items('Impactos directos')).toHaveLength(1));
    expect(screen.queryByText('Web Interna')).not.toBeInTheDocument();
    const summary = within(resultRegion()).getByRole('group', { name: 'Resumen del análisis' });
    expect(within(summary).getByText('Total de afectados').nextElementSibling).toHaveTextContent('3');
  });

  it.each([
    [400, 'El identificador del elemento no es un UUID válido.', 'El identificador del elemento no es un UUID válido.', 'No se pudo completar el análisis'],
    [404, 'Elemento no encontrado.', 'Elemento no encontrado.', 'Elemento no encontrado'],
    [500, 'Error interno del servidor. Neo4jError: secret', 'El servidor no pudo completar la operación. Inténtalo de nuevo más tarde.', 'No se pudo completar el análisis'],
  ])('error %i: mensaje público, sin detalles internos, y se puede volver a intentar', async (status, backendMessage, shown, title) => {
    const { user, impactCalls } = open(`/impact?elementId=${NAS.id}`, {
      impactHandler: () => jsonResponse(status, { status: 'error', message: backendMessage }),
    });
    await analyze(user);
    const alert = within(resultRegion()).getByRole('alert');
    expect(alert).toHaveTextContent(title);
    expect(alert).toHaveTextContent(shown);
    expect(screen.queryByText(/Neo4jError|secret/)).toBeNull();
    expect(screen.queryByRole('group', { name: 'Resumen del análisis' })).toBeNull();
    expect(screen.getByTestId('impact-announcer')).toHaveTextContent('No se pudo completar el análisis de «NAS-01».');
    await user.click(screen.getByRole('button', { name: 'Volver a analizar' }));
    await waitFor(() => expect(impactCalls(NAS.id)).toHaveLength(2));
  });

  it('error de red: mensaje propio del cliente', async () => {
    const { user } = open(`/impact?elementId=${NAS.id}`, { impactHandler: () => { throw new TypeError('Failed to fetch'); } });
    await analyze(user);
    expect(within(resultRegion()).getByRole('alert')).toHaveTextContent('No se pudo conectar con el backend. Comprueba que está en ejecución.');
  });

  it('si la nueva ejecución falla, no se sigue mostrando el resultado anterior como actual', async () => {
    let fail = false;
    const { user } = open(`/impact?elementId=${NAS.id}`, {
      impactHandler: (url, init, backend) => (fail ? jsonResponse(500, { status: 'error', message: 'x' }) : backend.handler(url, init)),
    });
    await analyze(user);
    expect(items('Impactos directos')).toHaveLength(2);
    fail = true;
    await user.click(screen.getByRole('button', { name: 'Volver a analizar' }));
    expect(await within(resultRegion()).findByRole('alert')).toHaveTextContent('No se pudo completar el análisis');
    expect(screen.queryByRole('region', { name: /^Impactos directos/ })).toBeNull();
  });

  it('cancelación: abandonar la pantalla aborta la petición y no deja error ni resultado', async () => {
    const signals = [];
    const { user, router, queryClient } = open(`/impact?elementId=${NAS.id}`, {
      impactHandler: (url, init) => new Promise((_, reject) => {
        signals.push(init.signal);
        init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Analizar impacto' }));
    await waitFor(() => expect(signals).toHaveLength(1));
    await act(() => router.navigate('/elements'));
    await waitFor(() => expect(signals[0].aborted).toBe(true));
    await waitFor(() => expect(queryClient.getQueryState(impactKeys.detail(NAS.id))?.fetchStatus).toBe('idle'));
    const state = queryClient.getQueryState(impactKeys.detail(NAS.id));
    expect(state.status).not.toBe('error');
    expect(state.data).toBeUndefined();

    // Al volver, la pantalla está como antes de ejecutar: ni error ni resultado.
    await act(() => router.navigate(`/impact?elementId=${NAS.id}`));
    expect(await screen.findByText('Todavía no se ha ejecutado el análisis')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('cambiar de elemento durante la consulta la cancela; el resultado tardío no aparece en el otro elemento', async () => {
    const signals = {};
    const { user, router } = open(`/impact?elementId=${NAS.id}`, {
      impactHandler: (url, init, backend) => {
        const id = url.pathname.split('/')[3];
        signals[id] = init.signal;
        if (id !== NAS.id) return backend.handler(url, init);
        return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Analizar impacto' }));
    await waitFor(() => expect(signals[NAS.id]).toBeDefined());
    await act(() => router.navigate(`/impact?elementId=${BD.id}`));
    await waitFor(() => expect(signals[NAS.id].aborted).toBe(true));
    await analyze(user);
    expect(within(resultRegion()).getByRole('group', { name: 'Resumen del análisis' })).toHaveTextContent('BD Clientes');
    expect(items('Impactos directos').map((li) => li.querySelector('span').textContent)).toEqual(['Portal Web']);
  });

  it('caché separada: la clave es [impact, id] y no toca elements, relationships ni graph', async () => {
    const { user, queryClient } = open(`/impact?elementId=${NAS.id}`);
    await analyze(user);
    const keys = queryClient.getQueryCache().getAll().map((q) => q.queryKey);
    expect(keys.filter((k) => k[0] === 'impact')).toEqual([['impact', NAS.id]]);
    expect(keys.some((k) => k[0] === 'graph' || k[0] === 'relationships')).toBe(false);
  });

  it('StrictMode: abrir la pantalla no ejecuta el análisis y ejecutarlo hace una sola petición', async () => {
    const { user, impactCalls } = open(`/impact?elementId=${NAS.id}`, { strict: true });
    await screen.findByText('Todavía no se ha ejecutado el análisis');
    expect(impactCalls(NAS.id)).toHaveLength(0);
    await analyze(user);
    expect(impactCalls(NAS.id)).toHaveLength(1);
    expect(items('Impactos directos')).toHaveLength(2);
  });
});

describe('/impact: accesibilidad', () => {
  it('teclado: el selector y el análisis funcionan sin ratón; resultados en listas HTML con texto', async () => {
    const { user } = open('/impact');
    const pick = await screen.findByRole('button', { name: `Seleccionar «NAS-01» (${NAS.id})` });
    pick.focus();
    await user.keyboard('{Enter}');
    const run = await screen.findByRole('button', { name: 'Analizar impacto' });
    run.focus();
    await user.keyboard(' ');
    await screen.findByRole('button', { name: 'Volver a analizar' });
    expect(run).toHaveFocus();
    const direct = screen.getByRole('region', { name: /^Impactos directos/ });
    expect(within(direct).getByRole('heading', { level: 3, name: 'Impactos directos (2)' })).toBeInTheDocument();
    expect(within(direct).getByRole('list')).toBeInTheDocument();
    // La clasificación y la profundidad están escritas: no dependen del color.
    expect(within(direct).getAllByText('Impacto directo')).toHaveLength(2);
    expect(within(direct).getAllByText('Nivel 1')).toHaveLength(2);
    const link = within(direct).getByRole('link', { name: `Abrir la ficha de «BD Clientes» (${BD.id})` });
    link.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('location')).toHaveTextContent(`/elements/${BD.id}`);
  });
});

describe('Integración con el detalle de Element', () => {
  it('«Analizar impacto» lleva a /impact?elementId=<id> y se conservan las demás acciones', async () => {
    const { user } = open(`/elements/${NAS.id}`);
    const actions = await screen.findByRole('group', { name: 'Acciones del elemento' });
    expect(within(actions).getByRole('button', { name: 'Editar' })).toBeInTheDocument();
    expect(within(actions).getByRole('button', { name: 'Desactivar' })).toBeInTheDocument();
    expect(within(actions).getByRole('link', { name: 'Explorar en mapa' })).toHaveAttribute('href', `/relationships?rootId=${NAS.id}`);
    await user.click(within(actions).getByRole('link', { name: 'Analizar impacto' }));
    expect(screen.getByTestId('location')).toHaveTextContent(`/impact?elementId=${NAS.id}`);
    expect(await screen.findByRole('region', { name: 'Elemento que presenta la falla' })).toHaveTextContent('NAS-01');
  });
});
