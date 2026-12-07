import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import cytoscape from 'cytoscape';
import { describe, expect, it, vi } from 'vitest';

import { createElementsBackend, element, renderApp } from '../../test/utils.jsx';
import { graphKeys } from './neighborhood.js';

/*
 * Ciclo de vida de la instancia de Cytoscape y alcance de la caché del
 * explorador. Cytoscape real en modo headless (jsdom no tiene canvas); cada
 * instancia creada se registra con un espía en destroy().
 */
vi.mock('cytoscape', async (importOriginal) => {
  const real = (await importOriginal()).default;
  const instances = [];
  const factory = (options) => {
    const cy = real({ ...options, container: undefined, headless: true, styleEnabled: true });
    vi.spyOn(cy, 'destroy');
    instances.push(cy);
    return cy;
  };
  factory.instances = instances;
  return { default: factory };
});

const PORTAL = element({ id: '11111111-1111-4111-8111-111111111111', name: 'Portal Web', kind: 'application' });
const DB = element({ id: '22222222-2222-4222-8222-222222222222', name: 'DB-CORE', kind: 'database' });
const SW = element({ id: '44444444-4444-4444-8444-444444444444', name: 'SW-CORE', kind: 'switch' });

/** Instancias creadas desde `mark` (las de pruebas anteriores no cuentan). */
const createdSince = (mark) => cytoscape.instances.slice(mark);
const alive = (list) => list.filter((cy) => !cy.destroyed());
const listeners = (cy) => cy.emitter().listeners.length;

/**
 * Espera a que exista la instancia viva del lienzo. Tras una carga diferida,
 * React puede ejecutar el efecto que crea Cytoscape después de mostrar el
 * contenedor.
 */
async function mapReady(mark) {
  await screen.findByTestId('graph-canvas');
  await waitFor(() => expect(alive(createdSince(mark)).length).toBeGreaterThan(0));
}

async function open(path, options = {}) {
  const backend = createElementsBackend([PORTAL, DB, SW], { dependencies: [[PORTAL.id, DB.id]], connections: [[PORTAL.id, SW.id]] });
  const user = userEvent.setup();
  const app = renderApp(path, { routes: { '*': backend.handler }, ...options });
  return { ...app, user, backend };
}

const go = (router, to) => act(() => router.navigate(to));
const nodeList = () => screen.getByRole('region', { name: 'Elementos del mapa' });

async function expandRoot(user) {
  await user.click(within(nodeList()).getByRole('button', { name: 'Explorar relaciones de «Portal Web»' }));
  await within(nodeList()).findByRole('button', { name: 'Actualizar relaciones de «Portal Web»' });
}

describe('Ciclo de vida de Cytoscape', () => {
  it('una sola instancia por montaje; al desmontar se retiran sus oyentes y se destruye una vez', async () => {
    const mark = cytoscape.instances.length;
    const { router } = await open(`/relationships?rootId=${PORTAL.id}`);
    await mapReady(mark);
    const created = createdSince(mark);
    expect(created).toHaveLength(1);
    const [cy] = created;
    expect(listeners(cy)).toBe(2); // tap en nodos y tap en relaciones

    await go(router, '/impact');
    await screen.findByRole('heading', { level: 1, name: 'Análisis de impacto' });
    await waitFor(() => expect(cy.destroy).toHaveBeenCalledTimes(1));
    expect(cy.destroyed()).toBe(true);
    expect(listeners(cy)).toBe(0);
    expect(createdSince(mark)).toHaveLength(1);
  });

  it('desmontar y volver a montar: la instancia anterior queda destruida y la nueva es la única viva', async () => {
    const mark = cytoscape.instances.length;
    const { router, user } = await open(`/relationships?rootId=${PORTAL.id}`);
    await mapReady(mark);
    await expandRoot(user);
    const [first] = createdSince(mark);
    expect(first.nodes()).toHaveLength(3);

    await go(router, '/impact');
    await go(router, `/relationships?rootId=${PORTAL.id}`);
    await mapReady(mark);
    const created = createdSince(mark);
    expect(created).toHaveLength(2);
    expect(alive(created)).toEqual([created[1]]);
    expect(first.destroy).toHaveBeenCalledTimes(1);
    expect(listeners(first)).toBe(0);
    // El nuevo montaje empieza de cero (solo la raíz) y funciona.
    const second = created[1];
    expect(second.nodes().map((n) => n.id())).toEqual([PORTAL.id]);
    await expandRoot(user);
    expect(second.nodes()).toHaveLength(3);

    // Cambiar de raíz también sustituye la instancia.
    await go(router, `/relationships?rootId=${DB.id}`);
    await screen.findByRole('heading', { level: 2, name: 'DB-CORE' });
    await waitFor(() => expect(createdSince(mark)).toHaveLength(3));
    const all = createdSince(mark);
    expect(alive(all)).toEqual([all[2]]);
    expect(all[2].nodes().map((n) => n.id())).toEqual([DB.id]);
  });

  it('desmontar toda la aplicación destruye la instancia', async () => {
    const mark = cytoscape.instances.length;
    const { unmount } = await open(`/relationships?rootId=${PORTAL.id}`);
    await mapReady(mark);
    const [cy] = createdSince(mark);
    unmount();
    expect(cy.destroyed()).toBe(true);
    expect(listeners(cy)).toBe(0);
  });

  it('React StrictMode: el montaje doble deja una sola instancia viva, sin oyentes residuales, y el mapa funciona', async () => {
    const mark = cytoscape.instances.length;
    const { router, user, fetchMock } = await open(`/relationships?rootId=${PORTAL.id}`, { strict: true });
    await mapReady(mark);
    const created = createdSince(mark);
    // StrictMode monta, desmonta y vuelve a montar: la primera instancia se limpia por completo.
    expect(created).toHaveLength(2);
    const [live] = alive(created);
    expect(alive(created)).toHaveLength(1);
    for (const cy of created.filter((c) => c !== live)) {
      expect(cy.destroy).toHaveBeenCalledTimes(1);
      expect(listeners(cy)).toBe(0);
    }
    expect(listeners(live)).toBe(2);
    expect(live.nodes().map((n) => n.id())).toEqual([PORTAL.id]);

    // Expandir, seleccionar en el mapa y restablecer operan sobre la instancia viva.
    await expandRoot(user);
    expect(live.nodes()).toHaveLength(3);
    expect(fetchMock.requests().filter((r) => r.url.pathname === `/api/elements/${PORTAL.id}/dependencies`)).toHaveLength(1);
    act(() => {
      live.getElementById(DB.id).emit('tap');
    });
    expect(await screen.findByRole('heading', { level: 2, name: 'DB-CORE' })).toBeInTheDocument();
    expect(live.getElementById(DB.id).hasClass('selected')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Restablecer mapa' }));
    expect(live.nodes()).toHaveLength(1);
    // La caché de la sesión sigue disponible tras el montaje doble: volver a explorar no repite peticiones.
    await expandRoot(user);
    expect(fetchMock.requests().filter((r) => r.url.pathname === `/api/elements/${PORTAL.id}/dependencies`)).toHaveLength(1);

    await go(router, '/impact');
    await screen.findByRole('heading', { level: 1, name: 'Análisis de impacto' });
    await waitFor(() => expect(alive(createdSince(mark))).toHaveLength(0));
    expect(createdSince(mark).every((cy) => listeners(cy) === 0)).toBe(true);
  });
});

describe('Caché del explorador', () => {
  it('al desmontar solo se eliminan las consultas [graph, neighborhood, …]; el resto de la caché se conserva', async () => {
    const mark = cytoscape.instances.length;
    const { router, user, queryClient } = await open('/relationships');
    // Listado de elementos (selector) y, al elegir, detalle de la raíz.
    await user.click(await screen.findByRole('button', { name: `Explorar desde «Portal Web» (${PORTAL.id})` }));
    await mapReady(mark);
    await expandRoot(user);
    // Consulta de la gestión de relaciones (otra funcionalidad), presente antes de salir.
    queryClient.setQueryData(['relationships', 'dependencies', DB.id], { elementId: DB.id, dependsOn: [], dependents: [] });

    const cache = queryClient.getQueryCache();
    const keyOf = (q) => JSON.stringify(q.queryKey);
    expect(cache.findAll({ queryKey: graphKeys.all }).map(keyOf)).toEqual([JSON.stringify(graphKeys.neighborhood(PORTAL.id))]);
    const foreign = cache.getAll().filter((q) => q.queryKey[0] !== 'graph');
    const foreignKeys = foreign.map(keyOf).sort();
    expect(foreignKeys).toEqual(expect.arrayContaining([
      JSON.stringify(['health', 'backend']),
      JSON.stringify(['health', 'neo4j']),
      JSON.stringify(['elements', 'detail', PORTAL.id]),
      JSON.stringify(['relationships', 'dependencies', DB.id]),
    ]));
    expect(foreignKeys.some((k) => k.startsWith('["elements","list"'))).toBe(true);

    await go(router, '/impact');
    await screen.findByRole('heading', { level: 1, name: 'Análisis de impacto' });

    expect(cache.findAll({ queryKey: graphKeys.all })).toHaveLength(0);
    // Las mismas consultas (mismos objetos, con sus datos), no recreadas.
    for (const query of foreign) {
      expect(cache.get(query.queryHash)).toBe(query);
      expect(query.state.data).toBeDefined();
    }
    expect(queryClient.getQueryData(['relationships', 'dependencies', DB.id])).toEqual({ elementId: DB.id, dependsOn: [], dependents: [] });
    await waitFor(() => expect(cache.getAll().map(keyOf).sort()).toEqual(foreignKeys));
  });
});
