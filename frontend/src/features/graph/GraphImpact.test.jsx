import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import cytoscape from 'cytoscape';
import { describe, expect, it, vi } from 'vitest';

import { createElementsBackend, deferred, element, jsonResponse, renderApp } from '../../test/utils.jsx';
import { impactKeys } from '../impact/useImpactAnalysis.js';
import { graphKeys } from './neighborhood.js';

/*
 * Análisis de impacto dentro del explorador gráfico: URL (rootId/impactId),
 * overlay sobre Cytoscape (headless, como en las demás pruebas del mapa),
 * afectados dentro y fuera del mapa, y convivencia con el ciclo de vida del mapa.
 */
vi.mock('cytoscape', async (importOriginal) => {
  const real = (await importOriginal()).default;
  const instances = [];
  const factory = (options) => {
    const cy = real({ ...options, container: undefined, headless: true, styleEnabled: true });
    vi.spyOn(cy, 'destroy');
    vi.spyOn(cy, 'layout');
    instances.push(cy);
    return cy;
  };
  factory.instances = instances;
  return { default: factory };
});

const cy = () => cytoscape.instances.filter((instance) => !instance.destroyed()).at(-1);

async function mapReady() {
  await screen.findByTestId('graph-canvas');
  await waitFor(() => expect(cy()?.nodes().nonempty()).toBe(true));
}

/*
 * FAR → API → PORTAL → DB → NAS; PORTAL — SW (conexión, no cuenta para el impacto); OLD (inactivo) → DB.
 * Impacto de NAS: DB (1), PORTAL (2), API (3), FAR (4). Impacto de DB: PORTAL (1), API (2), FAR (3).
 */
const NAS = element({ id: '11111111-1111-4111-8111-111111111111', name: 'NAS-01', kind: 'storage' });
const DB = element({ id: '22222222-2222-4222-8222-222222222222', name: 'DB-CORE', kind: 'database' });
const PORTAL = element({ id: '33333333-3333-4333-8333-333333333333', name: 'Portal Web', kind: 'application' });
const API = element({ id: '44444444-4444-4444-8444-444444444444', name: 'API Pedidos', kind: 'service' });
const FAR = element({ id: '55555555-5555-4555-8555-555555555555', name: 'App Remota', kind: 'application' });
const SW = element({ id: '66666666-6666-4666-8666-666666666666', name: 'SW-CORE', kind: 'switch' });
const OLD = element({ id: '77777777-7777-4777-8777-777777777777', name: 'Legado', kind: 'server', status: 'inactive' });
const ALL = [NAS, DB, PORTAL, API, FAR, SW, OLD];

const impactPath = (id) => `/api/elements/${id}/impact`;

/** `hold`: { [pathname]: promesa } retiene esas respuestas hasta que la prueba las suelte. */
function setup(path, { strict = false, impactHandler, hold = {} } = {}) {
  const backend = createElementsBackend(ALL, {
    dependencies: [[FAR.id, API.id], [API.id, PORTAL.id], [PORTAL.id, DB.id], [DB.id, NAS.id], [OLD.id, DB.id]],
    connections: [[PORTAL.id, SW.id]],
  });
  const handler = async (url, init) => {
    if (hold[url.pathname]) await hold[url.pathname];
    if (impactHandler && url.pathname.endsWith('/impact')) return impactHandler(url, init, backend);
    return backend.handler(url, init);
  };
  const user = userEvent.setup();
  const app = renderApp(path, { routes: { '*': handler }, strict });
  const impactCalls = (id) => app.fetchMock.requests().filter((r) => r.url.pathname === impactPath(id));
  const allImpactCalls = () => app.fetchMock.requests().filter((r) => r.url.pathname.endsWith('/impact'));
  const requests = (method, pathname) => app.fetchMock.requests().filter((r) => r.method === method && r.url.pathname === pathname);
  return { ...app, backend, user, impactCalls, allImpactCalls, requests };
}

const location = () => screen.getByTestId('location').textContent;
const nodeList = () => screen.getByRole('region', { name: 'Elementos del mapa' });
const selectionPanel = () => screen.getByRole('complementary', { name: 'Detalle de la selección' });
const impactPanel = () => screen.getByRole('region', { name: 'Análisis de impacto' });
const queryImpactPanel = () => screen.queryByRole('region', { name: 'Análisis de impacto' });
const listOf = (title) => within(impactPanel()).getByRole('region', { name: new RegExp(`^${title}`) });
const namesIn = (title) => within(listOf(title)).queryAllByRole('listitem').map((li) => li.querySelector('span').textContent);
const impactAnnouncer = () => screen.getByTestId('impact-announcer');

const IMPACT_CLASSES = ['impact-analyzed', 'impact-direct', 'impact-indirect', 'impact-none'];
const roleOf = (node) => IMPACT_CLASSES.find((c) => cy().getElementById(node.id).hasClass(c)) ?? null;
const roles = (...nodes) => Object.fromEntries(nodes.map((n) => [n.name, roleOf(n)]));
const snapshot = () => ({
  nodes: cy().nodes().map((n) => n.id()).sort(),
  edges: cy().edges().map((e) => e.id()).sort(),
  positions: Object.fromEntries(cy().nodes().map((n) => [n.id(), { ...n.position() }])),
});

async function expand(user, node) {
  await user.click(within(nodeList()).getByRole('button', { name: `Explorar relaciones de «${node.name}»` }));
  await within(nodeList()).findByRole('button', { name: `Actualizar relaciones de «${node.name}»` });
}

async function select(user, node) {
  await user.click(within(nodeList()).getByRole('button', { name: new RegExp(`^${node.name}`) }));
  await within(selectionPanel()).findByRole('heading', { level: 2, name: node.name });
}

async function analyzeSelected(user) {
  await user.click(within(selectionPanel()).getByRole('button', { name: 'Analizar impacto' }));
}

/** Espera a que el panel muestre un resultado (resumen) del elemento analizado. */
const resultShown = (name) => waitFor(() => expect(within(impactPanel()).getByRole('group', { name: 'Resumen del análisis' })).toHaveTextContent(name));

describe('URL: rootId e impactId', () => {
  it('rootId = impactId: una sola petición; la raíz es el elemento analizado y los afectados no cargados se listan aparte', async () => {
    const { impactCalls, allImpactCalls } = setup(`/relationships?rootId=${DB.id}&impactId=${DB.id}`);
    await mapReady();
    await resultShown('DB-CORE');
    expect(impactCalls(DB.id)).toHaveLength(1);
    expect(allImpactCalls()).toHaveLength(1);
    expect(roleOf(DB)).toBe('impact-analyzed');
    expect(cy().getElementById(DB.id).data('label')).toContain('Elemento analizado');
    // Solo la raíz está cargada: los tres afectados están fuera del mapa, sin nodos ni aristas inventados.
    expect(namesIn('Afectados dentro del mapa')).toEqual([]);
    expect(namesIn('Afectados fuera del mapa')).toEqual(['Portal Web', 'API Pedidos', 'App Remota']);
    expect(cy().nodes()).toHaveLength(1);
    expect(cy().edges()).toHaveLength(0);
    const far = within(listOf('Afectados fuera del mapa')).getAllByRole('listitem')[2];
    expect(far).toHaveTextContent('Aplicación');
    expect(far).toHaveTextContent('Estado: Activo');
    expect(far).toHaveTextContent('Nivel 3');
    expect(far).toHaveTextContent('Impacto indirecto');
    expect(within(far).getByRole('link', { name: `Abrir la ficha de «App Remota» (${FAR.id})` })).toHaveAttribute('href', `/elements/${FAR.id}`);
    expect(location()).toBe(`/relationships?rootId=${DB.id}&impactId=${DB.id}`);
  });

  it('sin rootId, impactId hace de raíz y la URL se completa con ambos', async () => {
    const { impactCalls } = setup(`/relationships?impactId=${NAS.id}`);
    await mapReady();
    expect(location()).toBe(`/relationships?rootId=${NAS.id}&impactId=${NAS.id}`);
    await resultShown('NAS-01');
    expect(impactCalls(NAS.id)).toHaveLength(1);
    expect(roleOf(NAS)).toBe('impact-analyzed');
  });

  it('recargar la página con los parámetros reconstruye el análisis (raíz distinta del analizado)', async () => {
    const { impactCalls, user } = setup(`/relationships?rootId=${PORTAL.id}&impactId=${NAS.id}`);
    await mapReady();
    await resultShown('NAS-01');
    expect(impactCalls(NAS.id)).toHaveLength(1);
    // NAS no está en el mapa: se recupera su ficha para mostrar sus datos.
    const analyzed = within(impactPanel()).getByText('Elemento analizado', { selector: 'p' }).parentElement;
    expect(analyzed).toHaveTextContent('NAS-01');
    expect(analyzed).toHaveTextContent('Almacenamiento');
    expect(analyzed).toHaveTextContent('No está en el mapa');
    expect(roles(PORTAL)).toEqual({ 'Portal Web': 'impact-indirect' });
    expect(cy().getElementById(PORTAL.id).data('label')).toContain('Impacto indirecto · Nivel 2');
    expect(namesIn('Afectados dentro del mapa')).toEqual(['Portal Web']);
    expect(namesIn('Afectados fuera del mapa')).toEqual(['DB-CORE', 'API Pedidos', 'App Remota']);

    // Al expandir, los nodos nuevos se clasifican solos, sin otra petición de impacto.
    await expand(user, PORTAL);
    expect(roles(PORTAL, DB, API, SW)).toEqual({ 'Portal Web': 'impact-indirect', 'DB-CORE': 'impact-direct', 'API Pedidos': 'impact-indirect', 'SW-CORE': 'impact-none' });
    expect(cy().getElementById(DB.id).data('label')).toContain('Impacto directo · Nivel 1');
    expect(namesIn('Afectados dentro del mapa')).toEqual(['DB-CORE', 'Portal Web', 'API Pedidos']);
    expect(namesIn('Afectados fuera del mapa')).toEqual(['App Remota']);
    await expand(user, DB);
    expect(roleOf(NAS)).toBe('impact-analyzed');
    expect(within(impactPanel()).getByText('Elemento analizado', { selector: 'p' }).parentElement).not.toHaveTextContent('No está en el mapa');
    expect(impactCalls(NAS.id)).toHaveLength(1);
  });

  it('impactId no válido: error, ninguna petición de impacto y «Limpiar análisis» lo quita sin reiniciar el mapa', async () => {
    const { user, allImpactCalls } = setup(`/relationships?rootId=${DB.id}&impactId=no-valido`);
    await mapReady();
    expect(within(impactPanel()).getByRole('alert')).toHaveTextContent('Identificador de análisis no válido');
    await expand(user, DB);
    const before = snapshot();
    await user.click(within(impactPanel()).getByRole('button', { name: 'Limpiar análisis' }));
    expect(location()).toBe(`/relationships?rootId=${DB.id}`);
    expect(queryImpactPanel()).toBeNull();
    expect(snapshot()).toEqual(before);
    expect(allImpactCalls()).toHaveLength(0);
  });

  it('impactId inexistente: «Elemento no encontrado», sin reintentos, y se puede corregir', async () => {
    const missing = '99999999-9999-4999-8999-999999999999';
    const { user, impactCalls } = setup(`/relationships?rootId=${DB.id}&impactId=${missing}`);
    await mapReady();
    expect(await within(impactPanel()).findByRole('alert')).toHaveTextContent('Elemento no encontrado');
    expect(impactCalls(missing)).toHaveLength(1);
    expect(within(impactPanel()).queryByRole('button', { name: 'Volver a analizar' })).toBeNull();
    // Corregir: analizar otro elemento sustituye el parámetro.
    await analyzeSelected(user);
    expect(location()).toBe(`/relationships?rootId=${DB.id}&impactId=${DB.id}`);
    await resultShown('DB-CORE');
    expect(within(impactPanel()).queryByRole('alert')).toBeNull();
  });
});

describe('Análisis desde el mapa', () => {
  it('nodo distinto de la raíz: actualiza impactId, resalta directos e indirectos y conserva el mapa', async () => {
    const { user, impactCalls } = setup(`/relationships?rootId=${PORTAL.id}`);
    await mapReady();
    await expand(user, PORTAL);
    await expand(user, DB);
    const instance = cy();
    const before = snapshot();
    const layouts = instance.layout.mock.calls.length;

    await select(user, NAS);
    await analyzeSelected(user);
    expect(location()).toBe(`/relationships?rootId=${PORTAL.id}&impactId=${NAS.id}`);
    await resultShown('NAS-01');
    expect(impactCalls(NAS.id)).toHaveLength(1);
    expect(roles(NAS, DB, PORTAL, API, SW)).toEqual({
      'NAS-01': 'impact-analyzed',
      'DB-CORE': 'impact-direct',
      'Portal Web': 'impact-indirect',
      'API Pedidos': 'impact-indirect',
      'SW-CORE': 'impact-none',
    });
    // Ni nodos, ni aristas, ni posiciones cambian; misma instancia y sin redistribuir.
    expect(snapshot()).toEqual(before);
    expect(cy()).toBe(instance);
    expect(instance.destroy).not.toHaveBeenCalled();
    expect(instance.layout.mock.calls.length).toBe(layouts);
    // Texto en el panel de selección y en la lista.
    expect(within(selectionPanel()).getByText('Impacto').nextElementSibling).toHaveTextContent('Elemento analizado');
    expect(within(nodeList()).getByRole('button', { name: /^Portal Web/ })).toHaveTextContent('Impacto indirecto · Nivel 2');
    expect(impactAnnouncer()).toHaveTextContent('Análisis de impacto de «NAS-01»: 4 elementos afectados (1 directo, 3 indirectos). En el mapa: 3; fuera del mapa: 1.');

    // Otro nodo: sustituye el análisis anterior en el mismo mapa.
    await select(user, PORTAL);
    await analyzeSelected(user);
    expect(location()).toBe(`/relationships?rootId=${PORTAL.id}&impactId=${PORTAL.id}`);
    await resultShown('Portal Web');
    expect(roles(PORTAL, DB, NAS, API, SW)).toEqual({
      'Portal Web': 'impact-analyzed',
      'DB-CORE': 'impact-none',
      'NAS-01': 'impact-none',
      'API Pedidos': 'impact-direct',
      'SW-CORE': 'impact-none',
    });
    expect(namesIn('Afectados fuera del mapa')).toEqual(['App Remota']);
    expect(cy()).toBe(instance);
    expect(snapshot()).toEqual(before);
    expect(instance.layout.mock.calls.length).toBe(layouts);
  });

  it('«Limpiar análisis»: quita solo las clases del overlay, conserva nodos y aristas, no hace peticiones y deja el foco en el panel', async () => {
    const { user, fetchMock, queryClient } = setup(`/relationships?rootId=${DB.id}&impactId=${DB.id}`);
    await mapReady();
    await resultShown('DB-CORE');
    await expand(user, DB);
    const before = snapshot();
    const classesBefore = cy().getElementById(DB.id).classes().filter((c) => !c.startsWith('impact-'));
    const calls = fetchMock.mock.calls.length;
    const layouts = cy().layout.mock.calls.length;

    await user.click(within(impactPanel()).getByRole('button', { name: 'Limpiar análisis' }));
    expect(location()).toBe(`/relationships?rootId=${DB.id}`);
    expect(queryImpactPanel()).toBeNull();
    expect(cy().nodes().every((n) => IMPACT_CLASSES.every((c) => !n.hasClass(c)))).toBe(true);
    expect(cy().getElementById(DB.id).classes()).toEqual(classesBefore);
    expect(cy().getElementById(DB.id).data('label')).not.toContain('Elemento analizado');
    expect(snapshot()).toEqual(before);
    expect(cy().layout.mock.calls.length).toBe(layouts);
    expect(fetchMock.mock.calls.length).toBe(calls);
    expect(within(selectionPanel()).getByRole('heading', { level: 2, name: 'DB-CORE' })).toHaveFocus();
    expect(impactAnnouncer()).toHaveTextContent('Análisis de impacto retirado. El mapa conserva sus elementos y relaciones.');
    // La caché del análisis se conserva: volver a analizar es una acción explícita.
    expect(queryClient.getQueryData(impactKeys.detail(DB.id))).toBeDefined();
    expect(screen.queryByText('Leyenda del análisis de impacto')).toBeNull();
  });

  it('«Analizar impacto» queda marcado como no disponible y con el foco durante la consulta; sin peticiones duplicadas', async () => {
    const gate = deferred();
    const { user, impactCalls } = setup(`/relationships?rootId=${DB.id}`, {
      impactHandler: async (url, init, backend) => {
        await gate.promise;
        return backend.handler(url, init);
      },
    });
    await mapReady();
    const button = within(selectionPanel()).getByRole('button', { name: 'Analizar impacto' });
    await user.click(button);
    expect(await within(selectionPanel()).findByRole('button', { name: 'Analizando…' })).toBe(button);
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveFocus();
    expect(impactPanel()).toHaveAttribute('aria-busy', 'true');
    expect(within(impactPanel()).getByRole('button', { name: 'Analizando…' })).toHaveAttribute('aria-disabled', 'true');
    await user.click(button); // ignorado
    await user.keyboard('{Enter}'); // ignorado
    expect(impactCalls(DB.id)).toHaveLength(1);
    await act(async () => gate.resolve());
    await resultShown('DB-CORE');
    expect(button).toHaveTextContent('Analizar impacto');
    expect(button).toHaveFocus();
    expect(impactCalls(DB.id)).toHaveLength(1);

    // «Volver a analizar» hace una nueva petición y sustituye el resultado.
    await user.click(within(impactPanel()).getByRole('button', { name: 'Volver a analizar' }));
    await waitFor(() => expect(impactCalls(DB.id)).toHaveLength(2));
    await resultShown('DB-CORE');
  });

  it('una respuesta antigua no reactiva un análisis reemplazado (la petición anterior se cancela)', async () => {
    const held = {};
    const { user } = setup(`/relationships?rootId=${PORTAL.id}`, {
      impactHandler: async (url, init, backend) => {
        const id = url.pathname.split('/')[3];
        const gate = deferred();
        held[id] = { gate, signal: init.signal };
        await gate.promise;
        return backend.handler(url, init);
      },
    });
    await mapReady();
    await expand(user, PORTAL);
    await select(user, DB);
    await analyzeSelected(user);
    await waitFor(() => expect(held[DB.id]).toBeDefined());
    await select(user, PORTAL);
    await analyzeSelected(user);
    await waitFor(() => expect(held[PORTAL.id]).toBeDefined());
    expect(held[DB.id].signal.aborted).toBe(true);
    expect(held[PORTAL.id].signal.aborted).toBe(false);

    await act(async () => held[DB.id].gate.resolve()); // llega tarde la respuesta abandonada
    await act(async () => held[PORTAL.id].gate.resolve());
    await resultShown('Portal Web');
    expect(location()).toBe(`/relationships?rootId=${PORTAL.id}&impactId=${PORTAL.id}`);
    expect(roles(PORTAL, DB, API, SW)).toEqual({ 'Portal Web': 'impact-analyzed', 'DB-CORE': 'impact-none', 'API Pedidos': 'impact-direct', 'SW-CORE': 'impact-none' });
    expect(within(impactPanel()).queryByRole('alert')).toBeNull();
  });

  it('elemento inactivo: advertencia ELEMENT_INACTIVE y ningún nodo resaltado', async () => {
    const { user } = setup(`/relationships?rootId=${DB.id}`);
    await mapReady();
    await expand(user, DB);
    await select(user, OLD);
    await analyzeSelected(user);
    await waitFor(() => expect(within(impactPanel()).getByText('No se ejecutó el análisis')).toBeInTheDocument());
    expect(impactPanel()).toHaveTextContent('ELEMENT_INACTIVE');
    expect(within(impactPanel()).queryByRole('group', { name: 'Resumen del análisis' })).toBeNull();
    expect(cy().nodes().every((n) => IMPACT_CLASSES.every((c) => !n.hasClass(c)))).toBe(true);
    expect(impactAnnouncer()).toHaveTextContent('No se ejecutó el análisis de «Legado»: el elemento está inactivo.');
  });

  it('resultado truncado: advertencia y límite de 10 niveles en el panel', async () => {
    const { user } = setup(`/relationships?rootId=${DB.id}`, {
      impactHandler: (url) => jsonResponse(200, {
        status: 'ok',
        data: { elementId: url.pathname.split('/')[3], analyzed: true, affected: [{ id: PORTAL.id, name: PORTAL.name, kind: PORTAL.kind, depth: 1, impactType: 'direct' }], depthLimit: 10, truncated: true },
        warnings: [{ code: 'IMPACT_TRUNCATED', message: 'El análisis es parcial: existen dependientes activos a más de 10 niveles que no aparecen en el resultado.' }],
      }),
    });
    await mapReady();
    await analyzeSelected(user);
    await resultShown('DB-CORE');
    expect(impactPanel()).toHaveTextContent('Resultado parcial');
    expect(impactPanel()).toHaveTextContent('IMPACT_TRUNCATED');
    const summary = within(impactPanel()).getByRole('group', { name: 'Resumen del análisis' });
    expect(within(summary).getByText('Afectados encontrados').nextElementSibling).toHaveTextContent('1 (resultado parcial)');
    expect(within(summary).getByText('Límite del análisis').nextElementSibling).toHaveTextContent('10 niveles');
  });

  it('error 500: mensaje público, sin overlay, y «Volver a analizar» disponible', async () => {
    let fail = true;
    const { user, impactCalls } = setup(`/relationships?rootId=${DB.id}`, {
      impactHandler: (url, init, backend) => (fail ? jsonResponse(500, { status: 'error', message: 'Neo4jError: detalles' }) : backend.handler(url, init)),
    });
    await mapReady();
    await analyzeSelected(user);
    const alert = await within(impactPanel()).findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo completar el análisis');
    expect(alert).toHaveTextContent('El servidor no pudo completar la operación. Inténtalo de nuevo más tarde.');
    expect(screen.queryByText(/Neo4jError/)).toBeNull();
    expect(roleOf(DB)).toBeNull();
    fail = false;
    await user.click(within(impactPanel()).getByRole('button', { name: 'Volver a analizar' }));
    await resultShown('DB-CORE');
    expect(impactCalls(DB.id)).toHaveLength(2);
    expect(roleOf(DB)).toBe('impact-analyzed');
  });

  it('volver a analizar: durante la consulta y si falla, el resultado anterior no sigue resaltado como actual', async () => {
    let gate = null;
    let fail = false;
    const { user } = setup(`/relationships?rootId=${DB.id}&impactId=${DB.id}`, {
      impactHandler: async (url, init, backend) => {
        if (gate) await gate.promise;
        return fail ? jsonResponse(500, { status: 'error', message: 'x' }) : backend.handler(url, init);
      },
    });
    await mapReady();
    await expand(user, DB);
    await resultShown('DB-CORE');
    expect(roles(DB, PORTAL)).toEqual({ 'DB-CORE': 'impact-analyzed', 'Portal Web': 'impact-direct' });

    gate = deferred();
    fail = true;
    await user.click(within(impactPanel()).getByRole('button', { name: 'Volver a analizar' }));
    await within(impactPanel()).findByRole('button', { name: 'Analizando…' });
    expect(roles(DB, PORTAL)).toEqual({ 'DB-CORE': null, 'Portal Web': null });
    expect(within(impactPanel()).queryByRole('group', { name: 'Resumen del análisis' })).toBeNull();
    await act(async () => gate.resolve());
    expect(await within(impactPanel()).findByRole('alert')).toHaveTextContent('No se pudo completar el análisis');
    expect(roles(DB, PORTAL)).toEqual({ 'DB-CORE': null, 'Portal Web': null });
    expect(within(impactPanel()).queryByRole('region', { name: /^Afectados/ })).toBeNull();
  });

  it('seleccionar un afectado desde el panel lo selecciona en el mapa', async () => {
    const { user } = setup(`/relationships?rootId=${DB.id}&impactId=${DB.id}`);
    await mapReady();
    await expand(user, DB);
    await resultShown('DB-CORE');
    await user.click(within(listOf('Afectados dentro del mapa')).getByRole('button', { name: 'Seleccionar «Portal Web» en el mapa' }));
    expect(within(selectionPanel()).getByRole('heading', { level: 2, name: 'Portal Web' })).toHaveFocus();
    expect(cy().getElementById(PORTAL.id).hasClass('selected')).toBe(true);
    expect(cy().getElementById(PORTAL.id).hasClass('impact-direct')).toBe(true);
  });
});

describe('Convivencia con el ciclo de vida del mapa', () => {
  it('una expansión en curso al activar el overlay termina bien y sus nodos se clasifican', async () => {
    const gate = deferred();
    const { user, requests } = setup(`/relationships?rootId=${DB.id}`, { hold: { [`/api/elements/${DB.id}/dependencies`]: gate.promise } });
    await mapReady();
    await user.click(within(nodeList()).getByRole('button', { name: 'Explorar relaciones de «DB-CORE»' }));
    await within(nodeList()).findByRole('button', { name: 'Consultando… de «DB-CORE»' });
    // El análisis llega mientras la vecindad sigue retenida.
    await analyzeSelected(user);
    await resultShown('DB-CORE');
    expect(roleOf(DB)).toBe('impact-analyzed');
    expect(cy().nodes()).toHaveLength(1);
    expect(within(nodeList()).getByRole('button', { name: 'Consultando… de «DB-CORE»' })).toBeInTheDocument();

    await act(async () => gate.resolve());
    await within(nodeList()).findByRole('button', { name: 'Actualizar relaciones de «DB-CORE»' });
    expect(roles(DB, PORTAL, NAS)).toEqual({ 'DB-CORE': 'impact-analyzed', 'Portal Web': 'impact-direct', 'NAS-01': 'impact-none' });
    expect(cy().edges().map((e) => e.id()).sort()).toEqual([`DEPENDS_ON:${DB.id}:${NAS.id}`, `DEPENDS_ON:${PORTAL.id}:${DB.id}`, `DEPENDS_ON:${OLD.id}:${DB.id}`].sort());
    expect(requests('GET', `/api/elements/${DB.id}/dependencies`)).toHaveLength(1);
  });

  it('«Restablecer mapa» limpia también el análisis (impactId fuera de la URL), en la misma instancia', async () => {
    const { user, allImpactCalls } = setup(`/relationships?rootId=${DB.id}&impactId=${DB.id}`);
    await mapReady();
    await expand(user, DB);
    await resultShown('DB-CORE');
    const instance = cy();
    await user.click(screen.getByRole('button', { name: 'Restablecer mapa' }));
    expect(location()).toBe(`/relationships?rootId=${DB.id}`);
    expect(queryImpactPanel()).toBeNull();
    expect(cy()).toBe(instance);
    expect(cy().nodes().map((n) => n.id())).toEqual([DB.id]);
    expect(IMPACT_CLASSES.some((c) => cy().getElementById(DB.id).hasClass(c))).toBe(false);
    // Volver a expandir funciona y no hay clases de impacto.
    await expand(user, DB);
    expect(cy().nodes().every((n) => IMPACT_CLASSES.every((c) => !n.hasClass(c)))).toBe(true);
    expect(allImpactCalls()).toHaveLength(1);
  });

  it('salir del mapa con un análisis en curso lo cancela y destruye Cytoscape; las cachés siguen separadas', async () => {
    const signals = [];
    const { user, router, queryClient } = setup(`/relationships?rootId=${DB.id}`, {
      impactHandler: (url, init) => new Promise((_, reject) => {
        signals.push(init.signal);
        init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }),
    });
    await mapReady();
    await expand(user, DB);
    const instance = cy();
    await analyzeSelected(user);
    await waitFor(() => expect(signals).toHaveLength(1));
    expect(queryClient.getQueryCache().findAll({ queryKey: graphKeys.all })).not.toHaveLength(0);
    await act(() => router.navigate('/elements'));
    await waitFor(() => expect(signals[0].aborted).toBe(true));
    await waitFor(() => expect(instance.destroy).toHaveBeenCalledTimes(1));
    expect(instance.emitter().listeners).toHaveLength(0);
    const state = queryClient.getQueryState(impactKeys.detail(DB.id));
    await waitFor(() => expect(queryClient.getQueryState(impactKeys.detail(DB.id)).fetchStatus).toBe('idle'));
    expect(state.status).not.toBe('error');
    // El mapa borra su caché de vecindades; el análisis no la usa ni la comparte.
    expect(queryClient.getQueryCache().findAll({ queryKey: graphKeys.all })).toHaveLength(0);
  });

  it('StrictMode: carga con impactId → una sola instancia viva, una sola petición de impacto y overlay aplicado', async () => {
    const mark = cytoscape.instances.length;
    const { impactCalls } = setup(`/relationships?rootId=${PORTAL.id}&impactId=${DB.id}`, { strict: true });
    await mapReady();
    await resultShown('DB-CORE');
    const created = cytoscape.instances.slice(mark);
    expect(created.filter((c) => !c.destroyed())).toHaveLength(1);
    expect(impactCalls(DB.id)).toHaveLength(1);
    expect(roleOf(PORTAL)).toBe('impact-direct');
  });
});
