import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import cytoscape from 'cytoscape';
import { writeFileSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { createElementsBackend, element, renderApp } from '../../test/utils.jsx';
import { applyNeighborhood, createGraph } from './graphModel.js';

/*
 * Grafos sintéticos de 25, 50, 100 y 200 elementos (solo en pruebas). Se
 * comprueba que el explorador incorpora todos los vecinos sin límites ocultos
 * y que expandir no mueve los nodos ya colocados. Cytoscape se ejecuta en
 * modo headless (jsdom no tiene canvas): los tiempos NO incluyen el dibujo
 * en el navegador y no indican rendimiento de producción. Con
 * GRAPH_BENCH_OUT=<ruta> se escriben los tiempos medidos en ese archivo.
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
const SIZES = [25, 50, 100, 200];
const timings = [];
const id = (i) => `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`;

/** Elemento 0 = raíz. Vecinos 1..n-1 repartidos entre dependsOn, dependents y conexiones. */
function star(n) {
  const elements = Array.from({ length: n }, (_, i) => element({ id: id(i), name: `E-${String(i).padStart(3, '0')}`, status: i % 7 === 0 && i > 0 ? 'inactive' : 'active' }));
  const dependencies = [];
  const connections = [];
  for (let i = 1; i < n; i += 1) {
    if (i % 3 === 0) dependencies.push([id(0), id(i)]);
    else if (i % 3 === 1) dependencies.push([id(i), id(0)]);
    else connections.push([id(0), id(i)]);
  }
  return { elements, dependencies, connections };
}

/** Raíz con 10 vecinos; cada vecino con (n - 11) / 10 hojas propias. */
function starOfStars(n) {
  const elements = Array.from({ length: n }, (_, i) => element({ id: id(i), name: `S-${String(i).padStart(3, '0')}` }));
  const dependencies = [];
  for (let h = 1; h <= 10; h += 1) dependencies.push([id(0), id(h)]);
  for (let i = 11; i < n; i += 1) dependencies.push([id(1 + ((i - 11) % 10)), id(i)]);
  return { elements, dependencies, connections: [] };
}

afterAll(() => {
  if (process.env.GRAPH_BENCH_OUT) writeFileSync(process.env.GRAPH_BENCH_OUT, `${JSON.stringify(timings, null, 2)}\n`);
});

describe('Grafos sintéticos', () => {
  it.each(SIZES)('modelo puro: expansión de una raíz con %i elementos', (n) => {
    const { elements, dependencies, connections } = star(n);
    const byId = Object.fromEntries(elements.map((e) => [e.id, e]));
    const neighborhood = {
      dependsOn: dependencies.filter(([a]) => a === id(0)).map(([, b]) => byId[b]),
      dependents: dependencies.filter(([, b]) => b === id(0)).map(([a]) => byId[a]),
      connections: connections.map(([, b]) => byId[b]),
    };
    const t0 = performance.now();
    const { graph } = applyNeighborhood(createGraph(elements[0]), id(0), neighborhood);
    timings.push({ scenario: 'modelo: expansión de la raíz', nodes: n, ms: +(performance.now() - t0).toFixed(2) });
    expect(Object.keys(graph.nodes)).toHaveLength(n);
    expect(Object.keys(graph.edges)).toHaveLength(n - 1);
  });

  it.each(SIZES)('interfaz: expandir una raíz con %i elementos incorpora todos, sin límite oculto', async (n) => {
    const { elements, dependencies, connections } = star(n);
    const backend = createElementsBackend(elements, { dependencies, connections });
    const user = userEvent.setup();
    renderApp(`/relationships?rootId=${id(0)}`, { routes: { '*': backend.handler } });
    await mapReady();
    const t0 = performance.now();
    await user.click(screen.getByRole('button', { name: 'Explorar relaciones de «E-000»' }));
    await waitFor(() => expect(screen.getByTestId('graph-counter')).toHaveTextContent(`${n} elementos · ${n - 1} relaciones cargados`), { timeout: 10000 });
    timings.push({ scenario: 'interfaz: expansión de la raíz (estrella, distribución completa)', nodes: n, ms: +(performance.now() - t0).toFixed(1) });
    expect(cy().nodes()).toHaveLength(n);
    expect(cy().edges()).toHaveLength(n - 1);
    const items = within(screen.getByRole('region', { name: 'Elementos del mapa' })).getAllByRole('listitem');
    expect(items).toHaveLength(n);
  }, 20000);

  it.each(SIZES)('interfaz: %i elementos por expansiones sucesivas, sin mover los nodos ya colocados', async (n) => {
    const { elements, dependencies, connections } = starOfStars(n);
    const backend = createElementsBackend(elements, { dependencies, connections });
    const user = userEvent.setup();
    renderApp(`/relationships?rootId=${id(0)}`, { routes: { '*': backend.handler } });
    await mapReady();
    await user.click(screen.getByRole('button', { name: 'Explorar relaciones de «S-000»' }));
    await waitFor(() => expect(cy().nodes()).toHaveLength(11));
    const t0 = performance.now();
    for (let h = 1; h <= 10; h += 1) {
      const before = Object.fromEntries(cy().nodes().map((node) => [node.id(), { ...node.position() }]));
      const name = `S-${String(h).padStart(3, '0')}`;
      await user.click(screen.getByRole('button', { name: `Explorar relaciones de «${name}»` }));
      await screen.findByRole('button', { name: `Actualizar relaciones de «${name}»` }, { timeout: 10000 });
      for (const [nodeId, pos] of Object.entries(before)) expect(cy().getElementById(nodeId).position()).toEqual(pos);
    }
    timings.push({ scenario: 'interfaz: 10 expansiones sucesivas (colocación local)', nodes: n, ms: +(performance.now() - t0).toFixed(1) });
    expect(cy().nodes()).toHaveLength(n);
    expect(screen.getByTestId('graph-counter')).toHaveTextContent(`${n} elementos · ${n - 1} relaciones cargados`);

    const t1 = performance.now();
    await user.click(screen.getByRole('button', { name: 'Reorganizar' }));
    timings.push({ scenario: 'interfaz: «Reorganizar» (breadthfirst completo)', nodes: n, ms: +(performance.now() - t1).toFixed(1) });
    expect(cy().nodes()).toHaveLength(n);
  }, 60000);
});
