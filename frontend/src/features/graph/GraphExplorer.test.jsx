import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import cytoscape from 'cytoscape';
import { describe, expect, it, vi } from 'vitest';

import { BASE_URL, createElementsBackend, createFetchMock, deferred, element, jsonResponse, renderApp } from '../../test/utils.jsx';
import { createApiClient } from '../../services/api/client.js';
import { fetchNeighborhood } from './neighborhood.js';

/*
 * jsdom no tiene canvas: en las pruebas, Cytoscape se crea en modo headless
 * (sin dibujar). Es la biblioteca real: modelo del grafo, estilos, eventos y
 * distribución; solo se omite el renderizado. Se guardan las instancias para
 * inspeccionarlas.
 */
vi.mock('cytoscape', async (importOriginal) => {
  const real = (await importOriginal()).default;
  const instances = [];
  const factory = (options) => {
    const cy = real({ ...options, container: undefined, headless: true, styleEnabled: true });
    instances.push(cy);
    return cy;
  };
  factory.instances = instances;
  return { default: factory };
});

/** Instancia viva más reciente (las de pruebas anteriores ya se destruyeron al desmontar). */
const cy = () => cytoscape.instances.filter((instance) => !instance.destroyed()).at(-1);

/**
 * El lienzo está listo cuando existe su instancia viva con la raíz. Tras una
 * carga diferida, React puede ejecutar el efecto que crea Cytoscape después
 * de mostrar el contenedor: se espera a la instancia, no solo al <div>.
 */
async function mapReady() {
  await screen.findByTestId('graph-canvas');
  await waitFor(() => expect(cy()?.nodes().nonempty()).toBe(true));
}

const PORTAL = element({ id: '11111111-1111-4111-8111-111111111111', name: 'Portal Web', kind: 'application' });
const DB = element({ id: '22222222-2222-4222-8222-222222222222', name: 'DB-CORE', kind: 'database' });
const NAS = element({ id: '33333333-3333-4333-8333-333333333333', name: 'NAS-01', kind: 'storage' });
const SW = element({ id: '44444444-4444-4444-8444-444444444444', name: 'SW-CORE', kind: 'switch', status: 'inactive' });
const CACHE = element({ id: '55555555-5555-4555-8555-555555555555', name: 'Cache', kind: 'service' });
const TWIN = element({ id: '66666666-6666-4666-8666-666666666666', name: 'DB-CORE', kind: 'database' });
const ALL = [PORTAL, DB, NAS, SW, CACHE, TWIN];

const depsPath = (id) => `/api/elements/${id}/dependencies`;
const connPath = (id) => `/api/elements/${id}/connections`;
const depEdge = (a, b) => `DEPENDS_ON:${a.id}:${b.id}`;
const connEdge = (a, b) => `CONNECTED_TO:${[a.id, b.id].sort().join(':')}`;

/** PORTAL → DB → NAS; PORTAL — SW (inactivo); DB — CACHE. */
function setup(path, { routes = {}, state, graph = {} } = {}) {
  const backend = createElementsBackend(ALL, {
    dependencies: [[PORTAL.id, DB.id], [DB.id, NAS.id]],
    connections: [[PORTAL.id, SW.id], [DB.id, CACHE.id]],
    ...graph,
  });
  const user = userEvent.setup();
  const app = renderApp(path, { routes: { '*': backend.handler, ...routes }, state });
  const requests = (method, pathname) => app.fetchMock.requests().filter((r) => r.method === method && (!pathname || r.url.pathname === pathname));
  return { ...app, backend, user, requests };
}

async function openMap(root = PORTAL, options) {
  const ctx = setup(`/relationships?rootId=${root.id}`, options);
  await mapReady();
  return ctx;
}

const panel = () => screen.getByRole('complementary', { name: 'Detalle de la selección' });
const nodeList = () => screen.getByRole('region', { name: 'Elementos del mapa' });
const announcer = () => screen.getByTestId('graph-announcer');
const exploreButton = (name) => within(nodeList()).getByRole('button', { name: `Explorar relaciones de «${name}»` });

async function expand(user, node) {
  await user.click(exploreButton(node.name));
  await within(nodeList()).findByRole('button', { name: `Actualizar relaciones de «${node.name}»` });
}

describe('neighborhood (dependencias y conexiones en paralelo)', () => {
  it('pide ambas a la vez y rechaza sin resultado parcial si una falla', async () => {
    const gate = deferred();
    const fetchMock = createFetchMock({
      [depsPath(PORTAL.id)]: async () => { await gate.promise; return jsonResponse(200, { status: 'ok', data: { elementId: PORTAL.id, dependsOn: [], dependents: [] } }); },
      [connPath(PORTAL.id)]: () => jsonResponse(500, { status: 'error', message: 'Error interno del servidor.' }),
    });
    const client = createApiClient({ baseUrl: BASE_URL, fetchImpl: fetchMock });
    const result = fetchNeighborhood(client, PORTAL.id).then(() => null, (error) => error);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2)); // en paralelo: la segunda no espera a la primera
    gate.resolve();
    expect(await result).toMatchObject({ status: 500 });
  });

  it('rechaza una respuesta de otro elemento', async () => {
    const fetchMock = createFetchMock({
      [depsPath(PORTAL.id)]: () => jsonResponse(200, { status: 'ok', data: { elementId: DB.id, dependsOn: [], dependents: [] } }),
      [connPath(PORTAL.id)]: () => jsonResponse(200, { status: 'ok', data: { elementId: PORTAL.id, connections: [] } }),
    });
    const client = createApiClient({ baseUrl: BASE_URL, fetchImpl: fetchMock });
    await expect(fetchNeighborhood(client, PORTAL.id)).rejects.toMatchObject({ kind: 'parse' });
  });
});

describe('Selector del elemento raíz', () => {
  it('busca sin filtro de estado, ordenado por nombre y paginado; muestra activos e inactivos con su UUID', async () => {
    const { user, requests } = setup('/relationships');
    expect(await screen.findByRole('heading', { level: 2, name: 'Elige el elemento raíz' })).toBeInTheDocument();
    // La consulta del listado se lanza en un efecto: puede no haber salido aún cuando aparece el encabezado.
    await waitFor(() => expect(requests('GET', '/api/elements')).not.toHaveLength(0));
    const first = requests('GET', '/api/elements')[0].url.searchParams;
    expect(Object.fromEntries(first)).toEqual({ page: '1', limit: '20', sortBy: 'name', sortOrder: 'asc' });

    const picker = screen.getByRole('region', { name: 'Elige el elemento raíz' });
    const list = await within(picker).findByRole('list');
    expect(within(list).getByText('SW-CORE')).toBeInTheDocument();
    expect(within(list).getByText('Inactivo')).toBeInTheDocument();
    // Nombres repetidos, distinguibles por UUID.
    expect(within(list).getByText(DB.id)).toBeInTheDocument();
    expect(within(list).getByText(TWIN.id)).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: 'Buscar elemento' }), 'sw');
    await waitFor(() => expect(within(within(picker).getByRole('list')).getAllByRole('listitem')).toHaveLength(1));
    expect(Object.fromEntries(requests('GET', '/api/elements').at(-1).url.searchParams)).toEqual({ page: '1', limit: '20', search: 'sw', sortBy: 'name', sortOrder: 'asc' });
  });

  it('paginación', async () => {
    const many = Array.from({ length: 25 }, (_, i) => element({ id: `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`, name: `N-${String(i).padStart(2, '0')}` }));
    const backend = createElementsBackend(many);
    const user = userEvent.setup();
    const { fetchMock } = renderApp('/relationships', { routes: { '*': backend.handler } });
    expect(await screen.findByText('Página 1 de 2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Siguientes' }));
    expect(await screen.findByText('Página 2 de 2')).toBeInTheDocument();
    expect(await screen.findByText('N-24')).toBeInTheDocument();
    expect(fetchMock.urls().at(-1).searchParams.get('page')).toBe('2');
  });

  it('sin resultados y error con reintento', async () => {
    let fail = false;
    const backend = createElementsBackend(ALL);
    const user = userEvent.setup();
    renderApp('/relationships', {
      routes: { '/api/elements': (url, init) => (fail ? jsonResponse(500, { status: 'error', message: 'x' }) : backend.handler(url, init)) },
    });
    const box = await screen.findByRole('searchbox', { name: 'Buscar elemento' });
    await user.type(box, 'zzz');
    expect(await screen.findByText('No hay elementos que coincidan con «zzz».')).toBeInTheDocument();
    fail = true;
    await user.clear(box);
    await user.type(box, 'db');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se pudieron cargar los elementos.');
    fail = false;
    await user.click(within(alert).getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findAllByText('DB-CORE')).toHaveLength(2);
  });

  it('inventario vacío', async () => {
    const backend = createElementsBackend([]);
    renderApp('/relationships', { routes: { '*': backend.handler } });
    expect(await screen.findByText('No hay elementos en el inventario.')).toBeInTheDocument();
  });

  it('elegir un elemento: URL con rootId y mapa solo con la raíz, sin consultar relaciones', async () => {
    const { user, requests } = setup('/relationships');
    await user.click(await screen.findByRole('button', { name: `Explorar desde «SW-CORE» (${SW.id})` }));
    await mapReady();
    expect(screen.getByTestId('location')).toHaveTextContent(`/relationships?rootId=${SW.id}`);
    expect(cy().nodes().map((n) => n.id())).toEqual([SW.id]);
    expect(screen.getByTestId('graph-counter')).toHaveTextContent('1 elemento · 0 relaciones cargados');
    expect(requests('GET').filter((r) => /dependencies|connections/.test(r.url.pathname))).toHaveLength(0);
  });
});

describe('rootId en la URL', () => {
  it('enlace compartible: recupera el elemento e inicializa el mapa', async () => {
    const { requests } = await openMap(PORTAL);
    expect(requests('GET', `/api/elements/${PORTAL.id}`)).toHaveLength(1);
    expect(screen.getByRole('img', { name: /Mapa de relaciones de «Portal Web»: 1 elemento y 0 relaciones cargados/ })).toBeInTheDocument();
    expect(within(panel()).getByRole('heading', { level: 2, name: 'Portal Web' })).toBeInTheDocument();
  });

  it('elemento inexistente: error y opción de elegir otro', async () => {
    const { user } = setup('/relationships?rootId=99999999-9999-4999-8999-999999999999');
    expect(await screen.findByText('Elemento no encontrado')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Elegir otro elemento' }));
    expect(await screen.findByRole('heading', { name: 'Elige el elemento raíz' })).toBeInTheDocument();
  });

  it('identificador mal formado: error sin consultar la API', async () => {
    const { requests } = setup('/relationships?rootId=abc');
    expect(await screen.findByText('Identificador no válido')).toBeInTheDocument();
    expect(requests('GET').filter((r) => r.url.pathname.startsWith('/api/elements'))).toHaveLength(0);
  });
});

describe('Expansión progresiva', () => {
  it('raíz sin vecinos: se anuncia y queda marcada como consultada', async () => {
    const { user } = await openMap(NAS, { graph: { dependencies: [], connections: [] } });
    await expand(user, NAS);
    expect(announcer()).toHaveTextContent('«NAS-01» no tiene relaciones.');
    expect(within(panel()).getByText('Relaciones consultadas')).toBeInTheDocument();
    expect(cy().nodes()).toHaveLength(1);
  });

  it('dependencias salientes y conexiones: dirección real y estilos distintos en Cytoscape', async () => {
    const { user, requests } = await openMap(PORTAL);
    await expand(user, PORTAL);
    expect(requests('GET', depsPath(PORTAL.id))).toHaveLength(1);
    expect(requests('GET', connPath(PORTAL.id))).toHaveLength(1);

    const dep = cy().getElementById(depEdge(PORTAL, DB));
    expect(dep.source().id()).toBe(PORTAL.id);
    expect(dep.target().id()).toBe(DB.id);
    expect(dep.style('target-arrow-shape')).toBe('triangle');
    expect(dep.style('line-style')).toBe('solid');

    const conn = cy().getElementById(connEdge(PORTAL, SW));
    expect(conn.nonempty()).toBe(true);
    expect(conn.style('target-arrow-shape')).toBe('none');
    expect(conn.style('source-arrow-shape')).toBe('none');
    expect(conn.style('line-style')).toBe('dashed');

    // El inactivo sigue visible, identificado como tal (no como fallo).
    const sw = cy().getElementById(SW.id);
    expect(sw.visible()).toBe(true);
    expect(sw.hasClass('inactive')).toBe(true);
    expect(sw.data('label')).toContain('Inactivo');
    expect(announcer()).toHaveTextContent('Relaciones de «Portal Web»: 2 elementos nuevos y 2 relaciones nuevas.');
    expect(screen.getByTestId('graph-counter')).toHaveTextContent('3 elementos · 2 relaciones cargados');
  });

  it('dependencias entrantes: el dependiente apunta al elemento explorado', async () => {
    const { user } = await openMap(DB);
    await expand(user, DB);
    const incoming = cy().getElementById(depEdge(PORTAL, DB));
    expect(incoming.source().id()).toBe(PORTAL.id);
    expect(incoming.target().id()).toBe(DB.id);
    expect(cy().getElementById(depEdge(DB, NAS)).source().id()).toBe(DB.id);
    const relations = within(panel()).getByRole('group', { name: /Dependen de este elemento/ });
    expect(within(relations).getByRole('button', { name: 'Portal Web' })).toBeInTheDocument();
  });

  it('varios nodos y dedupe: la relación compartida aparece una vez; no se expanden vecinos solos', async () => {
    const { user, requests } = await openMap(PORTAL);
    await expand(user, PORTAL);
    expect(requests('GET', depsPath(DB.id))).toHaveLength(0); // sin expansión automática
    await expand(user, DB);
    expect(cy().edges(`[id = "${depEdge(PORTAL, DB)}"]`)).toHaveLength(1);
    expect(cy().nodes().map((n) => n.id()).sort()).toEqual([PORTAL.id, DB.id, NAS.id, SW.id, CACHE.id].sort());
    expect(cy().edges()).toHaveLength(4);
    // El homónimo DB-CORE (otro UUID) no se mezcla.
    expect(cy().getElementById(TWIN.id).empty()).toBe(true);
  });

  it('expansión repetida: reutiliza la caché; «Actualizar» vuelve a consultar', async () => {
    const { user, requests, backend } = await openMap(PORTAL);
    await expand(user, PORTAL);
    await user.click(within(nodeList()).getByRole('button', { name: 'Actualizar relaciones de «Portal Web»' }));
    await waitFor(() => expect(requests('GET', depsPath(PORTAL.id))).toHaveLength(2));
    // Actualizar refleja una relación eliminada entre tanto.
    backend.conns.splice(0, 1);
    await user.click(within(panel()).getByRole('button', { name: 'Actualizar relaciones' }));
    await waitFor(() => expect(cy().getElementById(connEdge(PORTAL, SW)).empty()).toBe(true));
    expect(announcer()).toHaveTextContent('1 relación ya no existe.');
    expect(cy().getElementById(SW.id).empty()).toBe(true);

    // Restablecer y volver a explorar: la vecindad sale de la caché, sin peticiones.
    const before = requests('GET', depsPath(PORTAL.id)).length;
    await user.click(screen.getByRole('button', { name: 'Restablecer mapa' }));
    await expand(user, PORTAL);
    expect(requests('GET', depsPath(PORTAL.id))).toHaveLength(before);
  });

  it('la caché dura lo que el explorador: al volver al mapa se ven los cambios hechos en el detalle', async () => {
    const { user, requests, backend } = await openMap(PORTAL);
    await expand(user, PORTAL);
    await user.click(within(panel()).getByRole('link', { name: 'Abrir detalle' }));
    await screen.findByRole('heading', { level: 1, name: /Portal Web/ });
    backend.deps.push([PORTAL.id, CACHE.id]); // cambio hecho fuera del mapa
    await user.click(await screen.findByRole('link', { name: 'Explorar en mapa' }));
    await mapReady();
    await expand(user, PORTAL);
    expect(requests('GET', depsPath(PORTAL.id)).length).toBeGreaterThanOrEqual(2);
    expect(cy().getElementById(depEdge(PORTAL, CACHE)).nonempty()).toBe(true);
  });

  it('la misma expansión no se ejecuta dos veces a la vez; la de otro nodo sí puede coexistir', async () => {
    const gate = deferred();
    let backendRef;
    const { user, requests, backend } = await openMap(PORTAL, {
      routes: { [depsPath(DB.id)]: async (url, init) => { await gate.promise; return backendRef.handler(url, init); } },
    });
    backendRef = backend;
    await expand(user, PORTAL);
    await user.click(exploreButton('DB-CORE'));
    const busy = within(nodeList()).getByRole('button', { name: 'Consultando… de «DB-CORE»' });
    expect(busy).toHaveAttribute('aria-disabled', 'true');
    expect(busy).toHaveFocus(); // aria-disabled, no disabled: el foco no se pierde
    await user.click(busy); // ignorado mientras consulta
    expect(requests('GET', depsPath(DB.id))).toHaveLength(1);
    expect(cy().getElementById(DB.id).hasClass('loading')).toBe(true);
    // Otra expansión (Portal) mientras DB sigue consultándose.
    await user.click(within(nodeList()).getByRole('button', { name: 'Actualizar relaciones de «Portal Web»' }));
    await waitFor(() => expect(requests('GET', depsPath(PORTAL.id))).toHaveLength(2));
    expect(requests('GET', depsPath(DB.id))).toHaveLength(1);
    gate.resolve();
    await within(nodeList()).findByRole('button', { name: 'Actualizar relaciones de «DB-CORE»' });
    expect(requests('GET', depsPath(DB.id))).toHaveLength(1);
    expect(cy().getElementById(NAS.id).nonempty()).toBe(true);
  });

  it('si falla una de las dos consultas: sin resultado parcial, error visible y reintento', async () => {
    let fail = true;
    let backendRef;
    const { user, backend } = await openMap(PORTAL, {
      routes: { [connPath(PORTAL.id)]: (url, init) => (fail ? jsonResponse(503, { status: 'error', message: 'Neo4j no está disponible.' }) : backendRef.handler(url, init)) },
    });
    backendRef = backend;
    await user.click(exploreButton('Portal Web'));
    const alert = await within(panel()).findByRole('alert');
    expect(alert).toHaveTextContent('No se pudieron consultar las relaciones de «Portal Web».');
    expect(alert).toHaveTextContent('Neo4j no está disponible.');
    expect(cy().nodes()).toHaveLength(1); // las dependencias (correctas) no se incorporan solas
    expect(cy().edges()).toHaveLength(0);
    expect(cy().getElementById(PORTAL.id).hasClass('error')).toBe(true);
    expect(within(panel()).getByText('Error al consultar las relaciones')).toBeInTheDocument();
    expect(announcer()).toHaveTextContent('No se pudieron consultar las relaciones de «Portal Web».');

    fail = false;
    const retry = within(panel()).getByRole('button', { name: 'Reintentar' });
    await user.click(retry);
    await waitFor(() => expect(cy().edges()).toHaveLength(2));
    expect(within(panel()).queryByRole('alert')).not.toBeInTheDocument();
    // El mismo botón (no se desmonta): conserva el foco.
    expect(within(panel()).getByRole('button', { name: 'Actualizar relaciones' })).toBe(retry);
    expect(retry).toHaveFocus();
  });

  it('una respuesta que llega después de «Restablecer mapa» se descarta', async () => {
    const gate = deferred();
    const responded = deferred();
    let backendRef;
    const { user, backend } = await openMap(PORTAL, {
      routes: {
        [depsPath(PORTAL.id)]: async (url, init) => {
          await gate.promise;
          const response = await backendRef.handler(url, init);
          responded.resolve();
          return response;
        },
      },
    });
    backendRef = backend;
    await user.click(exploreButton('Portal Web'));
    await user.click(screen.getByRole('button', { name: 'Restablecer mapa' }));
    expect(announcer()).toHaveTextContent('Mapa restablecido');
    // La respuesta antigua llega después del restablecimiento (sin temporizadores: se espera a la propia respuesta).
    await act(async () => {
      gate.resolve();
      await responded.promise;
    });
    expect(announcer()).toHaveTextContent('Mapa restablecido');
    expect(exploreButton('Portal Web')).toBeEnabled();
    expect(cy().nodes()).toHaveLength(1);
    expect(cy().edges()).toHaveLength(0);
  });
});

describe('Interfaz', () => {
  it('seleccionar en la lista o en el mapa produce el mismo resultado', async () => {
    const { user } = await openMap(PORTAL);
    await expand(user, PORTAL);
    const dbButton = within(nodeList()).getByRole('button', { name: /^DB-CORE/ });
    await user.click(dbButton);
    expect(dbButton).toHaveAttribute('aria-pressed', 'true');
    expect(dbButton).toHaveFocus();
    expect(within(panel()).getByRole('heading', { level: 2, name: 'DB-CORE' })).toBeInTheDocument();
    expect(cy().getElementById(DB.id).hasClass('selected')).toBe(true);
    expect(cy().getElementById(PORTAL.id).hasClass('selected')).toBe(false);

    cy().getElementById(SW.id).emit('tap');
    expect(await within(panel()).findByRole('heading', { level: 2, name: 'SW-CORE' })).toBeInTheDocument();
    expect(within(nodeList()).getByRole('button', { name: /^SW-CORE/ })).toHaveAttribute('aria-pressed', 'true');
    expect(cy().getElementById(SW.id).hasClass('selected')).toBe(true);
  });

  it('panel del nodo: solo datos devueltos por la API, estado de consulta y acciones', async () => {
    const { user } = await openMap(PORTAL);
    const p = panel();
    expect(within(p).getByText('Aplicación')).toBeInTheDocument();
    expect(within(p).getByText('Activo')).toBeInTheDocument();
    expect(within(p).getByText(PORTAL.id)).toBeInTheDocument();
    expect(within(p).getByText('Sí')).toBeInTheDocument();
    expect(within(p).getByText('Relaciones sin consultar')).toBeInTheDocument();
    expect(within(p).queryByText(/Descripción|Ubicación/)).not.toBeInTheDocument();
    await user.click(within(p).getByRole('button', { name: 'Explorar relaciones' }));
    expect(await within(panel()).findByRole('button', { name: 'Actualizar relaciones' })).toBeInTheDocument();
  });

  it('panel de una relación: quién depende de quién, y lenguaje bidireccional en las conexiones', async () => {
    const { user } = await openMap(PORTAL);
    await expand(user, PORTAL);
    await user.click(within(panel()).getByRole('button', { name: 'Ver la relación: «Portal Web» depende de «DB-CORE»' }));
    expect(within(panel()).getByRole('heading', { level: 2, name: /Dependencia/ })).toHaveFocus();
    expect(panel()).toHaveTextContent('«Portal Web» depende de «DB-CORE».');
    expect(panel()).toHaveTextContent('Dependiente: Portal Web');
    expect(panel()).toHaveTextContent('Requerido: DB-CORE');
    expect(cy().getElementById(depEdge(PORTAL, DB)).hasClass('selected')).toBe(true);

    cy().getElementById(connEdge(PORTAL, SW)).emit('tap');
    expect(await within(panel()).findByText('«Portal Web» y «SW-CORE» están conectados.')).toBeInTheDocument();
    expect(panel()).toHaveTextContent('sin dirección');
    expect(panel()).not.toHaveTextContent('Dependiente');
  });

  it('filtros: solo visuales, sin peticiones ni cambios en el grafo', async () => {
    const { user, fetchMock } = await openMap(PORTAL);
    await expand(user, PORTAL);
    const calls = fetchMock.mock.calls.length;
    await user.click(screen.getByRole('checkbox', { name: /Depende de/ }));
    expect(cy().getElementById(depEdge(PORTAL, DB)).visible()).toBe(false);
    expect(cy().getElementById(connEdge(PORTAL, SW)).visible()).toBe(true);
    expect(cy().edges()).toHaveLength(2);
    expect(screen.getByTestId('graph-counter')).toHaveTextContent('3 elementos · 2 relaciones cargados · 1 oculta por filtro');
    expect(within(panel()).getByRole('group', { name: /^Depende de \(1\).*oculto en el mapa/ })).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /Conectado con/ }));
    expect(cy().getElementById(connEdge(PORTAL, SW)).visible()).toBe(false);
    await user.click(screen.getByRole('checkbox', { name: /Depende de/ }));
    expect(cy().getElementById(depEdge(PORTAL, DB)).visible()).toBe(true);
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it('controles del mapa: zoom, ajuste, centrar raíz, reorganizar y restablecer', async () => {
    const { user, fetchMock } = await openMap(PORTAL);
    await expand(user, PORTAL);
    const z = cy().zoom();
    await user.click(screen.getByRole('button', { name: 'Acercar' }));
    expect(cy().zoom()).toBeGreaterThan(z);
    const z2 = cy().zoom();
    await user.click(screen.getByRole('button', { name: 'Alejar' }));
    expect(cy().zoom()).toBeLessThan(z2);
    await user.click(screen.getByRole('button', { name: 'Ajustar a la vista' }));
    await user.click(screen.getByRole('button', { name: 'Centrar raíz' }));
    await user.click(screen.getByRole('button', { name: 'Reorganizar' }));
    expect(cy().nodes()).toHaveLength(3);

    const calls = fetchMock.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Restablecer mapa' }));
    expect(cy().nodes().map((n) => n.id())).toEqual([PORTAL.id]);
    expect(cy().edges()).toHaveLength(0);
    expect(announcer()).toHaveTextContent('Mapa restablecido: solo queda el elemento raíz.');
    expect(within(panel()).getByText('Relaciones sin consultar')).toBeInTheDocument();
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it('expandir un nodo nuevo no mueve los que ya estaban', async () => {
    const { user } = await openMap(PORTAL);
    await expand(user, PORTAL);
    const before = Object.fromEntries(cy().nodes().map((n) => [n.id(), { ...n.position() }]));
    await expand(user, DB);
    for (const [id, pos] of Object.entries(before)) expect(cy().getElementById(id).position()).toEqual(pos);
    expect(cy().getElementById(NAS.id).position()).not.toEqual(before[DB.id]);
  });

  it('«Abrir detalle» navega al elemento', async () => {
    const { user } = await openMap(PORTAL);
    await user.click(within(panel()).getByRole('link', { name: 'Abrir detalle' }));
    expect(await screen.findByRole('heading', { level: 1, name: /Portal Web/ })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(`/elements/${PORTAL.id}`);
  });

  it('«Explorar en mapa» desde el detalle del elemento', async () => {
    const { user } = setup(`/elements/${DB.id}`);
    const link = await screen.findByRole('link', { name: 'Explorar en mapa' });
    expect(link).toHaveAttribute('href', `/relationships?rootId=${DB.id}`);
    await user.click(link);
    await mapReady();
    expect(cy().nodes().map((n) => n.id())).toEqual([DB.id]);
  });

  it('teclado: la lista permite seleccionar y expandir; el lienzo tiene descripción', async () => {
    const { user } = await openMap(PORTAL);
    const select = within(nodeList()).getByRole('button', { name: /^Portal Web/ });
    select.focus();
    await user.keyboard('{Tab}');
    expect(exploreButton('Portal Web')).toHaveFocus();
    await user.keyboard('{Enter}');
    const dbButton = await within(nodeList()).findByRole('button', { name: /^DB-CORE/ });
    expect(announcer()).toHaveTextContent('2 elementos nuevos');
    dbButton.focus();
    await user.keyboard('{Enter}');
    expect(dbButton).toHaveAttribute('aria-pressed', 'true');
    expect(within(panel()).getByRole('heading', { level: 2, name: 'DB-CORE' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /3 elementos y 2 relaciones cargados/ })).toBeInTheDocument();

    // Desde el panel: seleccionar un vecino lleva el foco al encabezado del panel.
    await user.click(within(panel()).getByRole('button', { name: 'Portal Web' }));
    expect(within(panel()).getByRole('heading', { level: 2, name: 'Portal Web' })).toHaveFocus();
  });

  it('lista textual: todos los nodos cargados con tipo, estado y estado de consulta', async () => {
    const { user } = await openMap(PORTAL);
    await expand(user, PORTAL);
    const items = within(nodeList()).getAllByRole('listitem');
    expect(items.map((li) => li.querySelector('button').textContent)).toEqual([
      'Portal Web · RaízAplicación · Activo · Relaciones consultadas',
      'DB-COREBase de datos · Activo · Relaciones sin consultar',
      'SW-CORESwitch · Inactivo · Relaciones sin consultar',
    ]);
  });

  it('al salir de la página se destruye la instancia de Cytoscape', async () => {
    const { user } = await openMap(PORTAL);
    const instance = cy();
    await user.click(within(panel()).getByRole('link', { name: 'Abrir detalle' }));
    await screen.findByRole('heading', { level: 1, name: /Portal Web/ });
    expect(instance.destroyed()).toBe(true);
  });
});
