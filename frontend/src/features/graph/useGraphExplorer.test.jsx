import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AppProviders } from '../../app/AppProviders.jsx';
import { createApiClient } from '../../services/api/client.js';
import { BASE_URL, createElementsBackend, createFetchMock, createTestQueryClient, deferred, element } from '../../test/utils.jsx';
import { graphKeys } from './neighborhood.js';
import { useGraphExplorer } from './useGraphExplorer.js';

/*
 * Expansión concurrente y «Restablecer mapa», a nivel del hook. Cada petición
 * de vecindad queda retenida en una promesa controlada (sin temporizadores) y
 * la prueba decide cuándo y en qué orden se resuelve.
 */

const PORTAL = element({ id: '11111111-1111-4111-8111-111111111111', name: 'Portal Web', kind: 'application' });
const DB = element({ id: '22222222-2222-4222-8222-222222222222', name: 'DB-CORE', kind: 'database' });
const NAS = element({ id: '33333333-3333-4333-8333-333333333333', name: 'NAS-01', kind: 'storage' });
const SW = element({ id: '44444444-4444-4444-8444-444444444444', name: 'SW-CORE', kind: 'switch' });
const CACHE = element({ id: '55555555-5555-4555-8555-555555555555', name: 'Cache', kind: 'service' });
const ROUTER = element({ id: '66666666-6666-4666-8666-666666666666', name: 'RT-EDGE', kind: 'router' });

const NEIGHBORHOOD = /^\/api\/elements\/([^/]+)\/(dependencies|connections)$/;

/** PORTAL → DB → NAS; PORTAL — SW; DB — CACHE; SW — ROUTER. */
function setup(root = PORTAL) {
  const backend = createElementsBackend([PORTAL, DB, NAS, SW, CACHE, ROUTER], {
    dependencies: [[PORTAL.id, DB.id], [DB.id, NAS.id]],
    connections: [[PORTAL.id, SW.id], [DB.id, CACHE.id], [SW.id, ROUTER.id]],
  });
  const held = []; // { elementId, gate, released }
  const fetchMock = createFetchMock({
    '*': async (url, init) => {
      const match = url.pathname.match(NEIGHBORHOOD);
      if (match) {
        const entry = { elementId: match[1], signal: init.signal, gate: deferred(), responded: deferred(), released: false };
        held.push(entry);
        await entry.gate.promise;
        const response = await backend.handler(url, init);
        entry.responded.resolve();
        return response;
      }
      return backend.handler(url, init);
    },
  });
  const queryClient = createTestQueryClient();
  const apiClient = createApiClient({ baseUrl: BASE_URL, fetchImpl: fetchMock });
  const wrapper = ({ children }) => <AppProviders apiClient={apiClient} queryClient={queryClient}>{children}</AppProviders>;
  const { result } = renderHook(() => useGraphExplorer(root), { wrapper });

  /** Peticiones de vecindad (dependencias + conexiones) hechas para un elemento. */
  const requestsFor = (id) => held.filter((e) => e.elementId === id);
  /** Suelta la expansión más antigua aún retenida de `id` (sus dos peticiones) y espera a que la red responda. */
  const release = async (id) => {
    const batch = requestsFor(id).filter((e) => !e.released).slice(0, 2);
    expect(batch).toHaveLength(2);
    await act(async () => {
      for (const entry of batch) {
        entry.released = true;
        entry.gate.resolve();
      }
      await Promise.all(batch.map((e) => e.responded.promise));
    });
  };
  /** Lanza expansiones dentro de un mismo act y devuelve sus promesas. */
  const run = (fn) => {
    let value;
    act(() => {
      value = fn(result.current);
    });
    return value;
  };
  const settle = (...promises) => act(async () => {
    await Promise.all(promises);
  });
  return { result, held, requestsFor, release, run, settle, queryClient, fetchMock };
}

const nodeIds = (state) => Object.keys(state.graph.nodes).sort();
const edgeIds = (state) => Object.keys(state.graph.edges).sort();
const ids = (...els) => els.map((e) => e.id).sort();

/** Expande PORTAL por completo: el mapa queda con PORTAL, DB y SW. */
async function expandRoot(ctx) {
  const p = ctx.run((x) => x.expand(PORTAL.id));
  await waitFor(() => expect(ctx.requestsFor(PORTAL.id)).toHaveLength(2));
  await ctx.release(PORTAL.id);
  await ctx.settle(p);
  expect(nodeIds(ctx.result.current)).toEqual(ids(PORTAL, DB, SW));
}

describe('Caso A: «Restablecer mapa» durante una expansión', () => {
  it('las respuestas antiguas no devuelven nodos ni relaciones eliminados por el restablecimiento', async () => {
    const ctx = setup();
    await expandRoot(ctx);
    const pending = ctx.run((x) => x.expand(DB.id));
    await waitFor(() => expect(ctx.requestsFor(DB.id)).toHaveLength(2));
    expect(ctx.result.current.loading).toEqual({ [DB.id]: true });

    expect(ctx.requestsFor(DB.id).map((e) => e.signal.aborted)).toEqual([false, false]);
    ctx.run((x) => x.reset());
    expect(nodeIds(ctx.result.current)).toEqual([PORTAL.id]);
    // La cancelación llega a fetch: las dos peticiones reciben la señal abortada.
    expect(ctx.requestsFor(DB.id).map((e) => e.signal.aborted)).toEqual([true, true]);

    await ctx.release(DB.id); // llegan las respuestas antiguas
    await ctx.settle(pending);

    const state = ctx.result.current;
    expect(nodeIds(state)).toEqual([PORTAL.id]);
    expect(state.graph.edges).toEqual({});
    expect(state.graph.expanded).toEqual({});
    expect(state.loading).toEqual({});
    expect(state.errors).toEqual({});
    expect(state.announcement).toBe('Mapa restablecido: solo queda el elemento raíz.');
    // La consulta abandonada no deja una vecindad en caché.
    expect(ctx.queryClient.getQueryData(graphKeys.neighborhood(DB.id))).toBeUndefined();
  });
});

describe('Caso A (bis): respuesta ya recibida pero aún no incorporada', () => {
  it('si el restablecimiento llega justo cuando la consulta termina, el resultado se descarta', async () => {
    const ctx = setup();
    await expandRoot(ctx);
    // «Restablecer» se intercala justo después de que la consulta se resuelva (ya no se puede
    // cancelar) y antes de que el explorador incorpore el resultado.
    const original = ctx.queryClient.fetchQuery.bind(ctx.queryClient);
    vi.spyOn(ctx.queryClient, 'fetchQuery').mockImplementation((options) => original(options).then((data) => {
      if (options.queryKey[2] === DB.id) ctx.result.current.reset();
      return data;
    }));
    const pending = ctx.run((x) => x.expand(DB.id));
    await waitFor(() => expect(ctx.requestsFor(DB.id)).toHaveLength(2));
    await ctx.release(DB.id);
    await ctx.settle(pending);
    const state = ctx.result.current;
    expect(nodeIds(state)).toEqual([PORTAL.id]);
    expect(state.graph.edges).toEqual({});
    expect(state.loading).toEqual({});
    expect(state.announcement).toBe('Mapa restablecido: solo queda el elemento raíz.');
  });
});

describe('Caso B: nueva expansión del mismo nodo tras restablecer', () => {
  it('la primera petición no libera el bloqueo de la segunda; no hay peticiones duplicadas', async () => {
    const ctx = setup();
    const first = ctx.run((x) => x.expand(PORTAL.id));
    await waitFor(() => expect(ctx.requestsFor(PORTAL.id)).toHaveLength(2));

    // Restablecer y volver a expandir en el mismo turno, antes de que la primera termine.
    const second = ctx.run((x) => {
      x.reset();
      return x.expand(PORTAL.id);
    });
    // La segunda hace su propia petición: no se une a la abandonada.
    await waitFor(() => expect(ctx.requestsFor(PORTAL.id)).toHaveLength(4));
    expect(ctx.result.current.loading).toEqual({ [PORTAL.id]: true });

    // Se resuelve la primera: no altera el mapa ni libera el bloqueo de la segunda.
    await ctx.release(PORTAL.id);
    await ctx.settle(first);
    expect(nodeIds(ctx.result.current)).toEqual([PORTAL.id]);
    expect(ctx.result.current.loading).toEqual({ [PORTAL.id]: true });

    // Tercera expansión mientras la segunda sigue pendiente: se ignora.
    const calls = ctx.fetchMock.mock.calls.length;
    const third = ctx.run((x) => x.expand(PORTAL.id));
    await ctx.settle(third);
    expect(ctx.fetchMock.mock.calls.length).toBe(calls);
    expect(ctx.requestsFor(PORTAL.id)).toHaveLength(4);

    // Se resuelve la segunda: resultado correcto.
    await ctx.release(PORTAL.id);
    await ctx.settle(second);
    // Solo se abortaron las peticiones abandonadas.
    expect(ctx.requestsFor(PORTAL.id).map((e) => e.signal.aborted)).toEqual([true, true, false, false]);
    const state = ctx.result.current;
    expect(nodeIds(state)).toEqual(ids(PORTAL, DB, SW));
    expect(edgeIds(state)).toEqual([`CONNECTED_TO:${PORTAL.id}:${SW.id}`, `DEPENDS_ON:${PORTAL.id}:${DB.id}`]);
    expect(state.loading).toEqual({});
    expect(state.graph.expanded).toEqual({ [PORTAL.id]: true });

    // El bloqueo quedó liberado: «Actualizar» puede volver a consultar.
    const refresh = ctx.run((x) => x.expand(PORTAL.id, { refresh: true }));
    await waitFor(() => expect(ctx.requestsFor(PORTAL.id)).toHaveLength(6));
    await ctx.release(PORTAL.id);
    await ctx.settle(refresh);
    expect(ctx.result.current.loading).toEqual({});
  });
});

describe('Caso C: expansiones simultáneas de nodos distintos', () => {
  it('ambas se ejecutan a la vez y sus resultados se incorporan, en cualquier orden de llegada', async () => {
    const ctx = setup();
    await expandRoot(ctx);
    const [db, sw] = ctx.run((x) => [x.expand(DB.id), x.expand(SW.id)]);
    await waitFor(() => {
      expect(ctx.requestsFor(DB.id)).toHaveLength(2);
      expect(ctx.requestsFor(SW.id)).toHaveLength(2);
    });
    expect(ctx.result.current.loading).toEqual({ [DB.id]: true, [SW.id]: true });

    // Llega primero la segunda.
    await ctx.release(SW.id);
    await ctx.settle(sw);
    expect(nodeIds(ctx.result.current)).toEqual(ids(PORTAL, DB, SW, ROUTER));
    expect(ctx.result.current.loading).toEqual({ [DB.id]: true });

    await ctx.release(DB.id);
    await ctx.settle(db);
    const state = ctx.result.current;
    expect(nodeIds(state)).toEqual(ids(PORTAL, DB, SW, ROUTER, NAS, CACHE));
    expect(edgeIds(state)).toEqual([
      `CONNECTED_TO:${PORTAL.id}:${SW.id}`,
      `CONNECTED_TO:${DB.id}:${CACHE.id}`,
      `CONNECTED_TO:${SW.id}:${ROUTER.id}`,
      `DEPENDS_ON:${PORTAL.id}:${DB.id}`,
      `DEPENDS_ON:${DB.id}:${NAS.id}`,
    ].sort());
    expect(state.graph.expanded).toEqual({ [PORTAL.id]: true, [DB.id]: true, [SW.id]: true });
    expect(state.loading).toEqual({});
    expect(state.errors).toEqual({});
    // Una petición por consulta: 2 nodos × (dependencias + conexiones).
    expect(ctx.requestsFor(DB.id)).toHaveLength(2);
    expect(ctx.requestsFor(SW.id)).toHaveLength(2);
  });
});
