import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { createElementsBackend, deferred, element, jsonResponse, renderApp } from '../../test/utils.jsx';

/*
 * Grafo de prueba:
 *   PORTAL -DEPENDS_ON-> DB -DEPENDS_ON-> NAS
 *   PORTAL -CONNECTED_TO- SW (SW inactivo)
 *   CACHE sin relaciones.
 */
const PORTAL = element({ id: '11111111-1111-4111-8111-111111111111', name: 'Portal Web', kind: 'application' });
const DB = element({ id: '22222222-2222-4222-8222-222222222222', name: 'DB-CORE', kind: 'database' });
const NAS = element({ id: '33333333-3333-4333-8333-333333333333', name: 'NAS-01', kind: 'storage' });
const SW = element({ id: '44444444-4444-4444-8444-444444444444', name: 'SW-CORE', kind: 'switch', status: 'inactive' });
const CACHE = element({ id: '55555555-5555-4555-8555-555555555555', name: 'Cache Redis', kind: 'service' });

const defaultGraph = () => ({ dependencies: [[PORTAL.id, DB.id], [DB.id, NAS.id]], connections: [[PORTAL.id, SW.id]] });
const createGraphBackend = (graph = {}) => createElementsBackend([PORTAL, DB, NAS, SW, CACHE], { ...defaultGraph(), ...graph });

function setup(path, { routes = {}, state, dependencies, connections, backend: given } = {}) {
  const graph = {};
  if (dependencies) graph.dependencies = dependencies;
  if (connections) graph.connections = connections;
  const backend = given ?? createGraphBackend(graph);
  const user = userEvent.setup();
  const app = renderApp(path, { routes: { '*': backend.handler, ...routes }, state });
  const requests = (method, pathname) => app.fetchMock.requests().filter((r) => r.method === method && (!pathname || r.url.pathname === pathname));
  return { ...app, backend, user, requests };
}

const depsRegion = () => screen.getByRole('region', { name: /^Este elemento depende de/ });
const connRegion = () => screen.getByRole('region', { name: /^Elementos conectados/ });
const dependentsGroup = () => screen.getByRole('group', { name: 'Elementos que dependen de este' });
const depsPath = (id) => `/api/elements/${id}/dependencies`;
const connPath = (id) => `/api/elements/${id}/connections`;

async function openDetail(path, options) {
  const ctx = setup(path, options);
  await screen.findByRole('heading', { level: 1 });
  await within(await screen.findByRole('region', { name: /^Este elemento depende de/ })).findByRole('button', { name: /Agregar dependencia/ });
  await waitFor(() => expect(within(connRegion()).queryByRole('status', { name: 'Cargando relaciones' })).not.toBeInTheDocument());
  await waitFor(() => expect(within(depsRegion()).queryByRole('status', { name: 'Cargando relaciones' })).not.toBeInTheDocument());
  return ctx;
}

/** Abre el diálogo de alta de la sección, busca y selecciona un candidato. */
async function pick(user, region, openLabel, search, optionName) {
  await user.click(within(region).getByRole('button', { name: openLabel }));
  const dialog = screen.getByRole('dialog', { name: openLabel });
  if (search) await user.type(within(dialog).getByRole('searchbox'), search);
  await user.click(await within(dialog).findByRole('radio', { name: optionName }));
  return dialog;
}

describe('Dependencias', () => {
  it('muestra lo que el elemento necesita y, aparte, lo que depende de él, con la dirección correcta', async () => {
    await openDetail(`/elements/${DB.id}`);
    const required = within(depsRegion()).getAllByRole('listitem').filter((li) => !dependentsGroup().contains(li));
    expect(required).toHaveLength(1);
    expect(within(required[0]).getByRole('link', { name: 'NAS-01' })).toHaveAttribute('href', `/elements/${NAS.id}`);
    expect(within(required[0]).getByText('Almacenamiento', { exact: false })).toBeInTheDocument();
    expect(within(required[0]).getByText('Activo')).toBeInTheDocument();
    expect(within(required[0]).getByRole('img', { name: 'depende de' })).toBeInTheDocument();
    // Las entrantes van en su propio grupo, sin acción de eliminar.
    expect(within(dependentsGroup()).getByRole('link', { name: 'Portal Web' })).toBeInTheDocument();
    expect(within(dependentsGroup()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('estado vacío', async () => {
    await openDetail(`/elements/${NAS.id}`);
    expect(within(depsRegion()).getByText('No depende de ningún elemento.')).toBeInTheDocument();
    expect(within(dependentsGroup()).getByRole('link', { name: 'DB-CORE' })).toBeInTheDocument();
  });

  it('crear: confirma la dirección, envía { requiredId }, cierra el diálogo y actualiza las dos cachés', async () => {
    // Se visita antes Cache Redis para que su listado quede en caché (staleTime infinito en pruebas).
    const { user, requests, backend } = await openDetail(`/elements/${CACHE.id}`);
    expect(within(dependentsGroup()).getByText('Ningún elemento depende de este.')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Volver a elementos' }));
    await user.click(await screen.findByRole('link', { name: 'Portal Web' }));
    await within(await screen.findByRole('region', { name: /^Este elemento depende de/ })).findByRole('link', { name: 'DB-CORE' });

    const dialog = await pick(user, depsRegion(), 'Agregar dependencia', 'cache', /Cache Redis/);
    expect(dialog).toHaveTextContent('El elemento actual dependerá del elemento seleccionado.');
    expect(within(dialog).getByText('«Portal Web» dependerá de «Cache Redis».')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Agregar dependencia' }));

    expect(await within(depsRegion()).findByText('«Portal Web» depende ahora de «Cache Redis».')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(requests('POST', depsPath(PORTAL.id)).map((r) => r.body)).toEqual([{ requiredId: CACHE.id }]);
    expect(backend.deps).toContainEqual([PORTAL.id, CACHE.id]);
    expect(await within(depsRegion()).findByRole('link', { name: 'Cache Redis' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(`/elements/${PORTAL.id}`);

    // El otro extremo también se invalidó: al volver, se relee y aparece como dependiente.
    const before = requests('GET', depsPath(CACHE.id)).length;
    await user.click(within(depsRegion()).getByRole('link', { name: 'Cache Redis' }));
    expect(await within(await screen.findByRole('group', { name: 'Elementos que dependen de este' })).findByRole('link', { name: 'Portal Web' })).toBeInTheDocument();
    expect(requests('GET', depsPath(CACHE.id)).length).toBeGreaterThan(before);
  });

  it('eliminar: confirmación que aclara que no se elimina ningún elemento; DELETE sin cuerpo', async () => {
    const { user, requests, backend } = await openDetail(`/elements/${PORTAL.id}`);
    await user.click(within(depsRegion()).getByRole('button', { name: 'Eliminar la dependencia de «DB-CORE»' }));
    const dialog = screen.getByRole('alertdialog', { name: '¿Eliminar la dependencia?' });
    expect(dialog).toHaveTextContent('Portal Web dejará de depender de DB-CORE.');
    expect(dialog).toHaveTextContent('ninguno de los dos elementos se elimina');
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: 'Eliminar dependencia' }));

    expect(await within(depsRegion()).findByText('«Portal Web» ya no depende de «DB-CORE».')).toBeInTheDocument();
    expect(within(depsRegion()).getByText('No depende de ningún elemento.')).toBeInTheDocument();
    const deletes = requests('DELETE', `${depsPath(PORTAL.id)}/${DB.id}`);
    expect(deletes).toHaveLength(1);
    expect(deletes[0].body).toBeUndefined();
    expect(backend.deps).toEqual([[DB.id, NAS.id]]);
    expect(backend.items).toHaveLength(5);
  });

  it('autorrelación rechazada por el backend (400): mensaje en el diálogo, que sigue abierto', async () => {
    const { user } = await openDetail(`/elements/${PORTAL.id}`, {
      routes: { [`POST ${depsPath(PORTAL.id)}`]: () => jsonResponse(400, { status: 'error', message: 'Un elemento no puede depender de sí mismo.' }) },
    });
    const dialog = await pick(user, depsRegion(), 'Agregar dependencia', '', /NAS-01/);
    await user.click(within(dialog).getByRole('button', { name: 'Agregar dependencia' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Un elemento no puede depender de sí mismo.');
    expect(screen.getByRole('dialog', { name: 'Agregar dependencia' })).toBeInTheDocument();
  });

  it('duplicado: el candidato ya relacionado no se puede elegir y un 409 del backend se muestra y relee', async () => {
    const { user, requests } = await openDetail(`/elements/${PORTAL.id}`, {
      routes: { [`POST ${depsPath(PORTAL.id)}`]: () => jsonResponse(409, { status: 'error', message: 'La dependencia ya existe.' }) },
    });
    await user.click(within(depsRegion()).getByRole('button', { name: 'Agregar dependencia' }));
    const dialog = screen.getByRole('dialog', { name: 'Agregar dependencia' });
    expect(await within(dialog).findByRole('radio', { name: /DB-CORE.*Ya es dependencia/ })).toBeDisabled();

    // Si la lista estaba desactualizada, el backend responde 409.
    const reads = requests('GET', depsPath(PORTAL.id)).length;
    await user.click(within(dialog).getByRole('radio', { name: /NAS-01/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Agregar dependencia' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('La dependencia ya existe.');
    expect(alert).toHaveTextContent('Se han vuelto a consultar los datos actuales.');
    await waitFor(() => expect(requests('GET', depsPath(PORTAL.id)).length).toBeGreaterThan(reads));
  });

  it('ciclo detectado por el backend (409): no se crea nada ni se muestra de forma optimista', async () => {
    const { user, backend, requests } = await openDetail(`/elements/${NAS.id}`);
    const dialog = await pick(user, depsRegion(), 'Agregar dependencia', 'portal', /Portal Web/);
    await user.click(within(dialog).getByRole('button', { name: 'Agregar dependencia' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('No se puede crear la dependencia: generaría un ciclo de dependencias (DEPENDS_ON).');
    expect(requests('POST', depsPath(NAS.id))).toHaveLength(1);
    expect(backend.deps).toHaveLength(2);
    expect(within(depsRegion()).getByText('No depende de ningún elemento.')).toBeInTheDocument();
  });

  it('elemento inexistente (404): mensaje del backend y relectura', async () => {
    const { user } = await openDetail(`/elements/${PORTAL.id}`, {
      routes: { [`POST ${depsPath(PORTAL.id)}`]: () => jsonResponse(404, { status: 'error', message: 'El elemento requerido no existe.' }) },
    });
    const dialog = await pick(user, depsRegion(), 'Agregar dependencia', '', /NAS-01/);
    await user.click(within(dialog).getByRole('button', { name: 'Agregar dependencia' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('El elemento requerido no existe.');
    expect(alert).toHaveTextContent('Se han vuelto a consultar los datos actuales.');
  });

  it('elemento requerido desactivado mientras tanto (409): mensaje y el candidato desaparece al releer', async () => {
    const { user, backend } = await openDetail(`/elements/${PORTAL.id}`);
    const dialog = await pick(user, depsRegion(), 'Agregar dependencia', '', /NAS-01/);
    backend.items.find((e) => e.id === NAS.id).status = 'inactive';
    await user.click(within(dialog).getByRole('button', { name: 'Agregar dependencia' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('El elemento requerido está inactivo y no admite dependencias nuevas.');
    await waitFor(() => expect(within(dialog).queryByRole('radio', { name: /NAS-01/ })).not.toBeInTheDocument());
  });

  it('503: mensaje del backend, el diálogo sigue abierto y no se reintenta', async () => {
    const { user, requests } = await openDetail(`/elements/${PORTAL.id}`, {
      routes: { [`POST ${depsPath(PORTAL.id)}`]: () => jsonResponse(503, { status: 'error', code: 'WRITE_QUEUE_FULL', message: 'El servidor está ocupado. Inténtalo de nuevo en unos instantes.' }) },
    });
    const dialog = await pick(user, depsRegion(), 'Agregar dependencia', '', /NAS-01/);
    await user.click(within(dialog).getByRole('button', { name: 'Agregar dependencia' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('El servidor está ocupado.');
    expect(requests('POST', depsPath(PORTAL.id))).toHaveLength(1);
    expect(within(dialog).getByRole('button', { name: 'Agregar dependencia' })).toBeEnabled();
  });

  it('resultado ambiguo al crear: no se afirma éxito ni fallo, se relee y no se reintenta', async () => {
    const { user, requests } = await openDetail(`/elements/${PORTAL.id}`, {
      routes: { [`POST ${depsPath(PORTAL.id)}`]: () => { throw new TypeError('Failed to fetch'); } },
    });
    const reads = requests('GET', depsPath(PORTAL.id)).length;
    const dialog = await pick(user, depsRegion(), 'Agregar dependencia', '', /NAS-01/);
    await user.click(within(dialog).getByRole('button', { name: 'Agregar dependencia' }));
    const alert = await within(depsRegion()).findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo confirmar si la dependencia se agregó.');
    expect(alert).toHaveTextContent('pudo haberse aplicado');
    expect(alert).toHaveTextContent('puede no reflejar todavía esta operación');
    expect(alert).not.toHaveTextContent('No se pudo agregar');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(requests('POST', depsPath(PORTAL.id))).toHaveLength(1);
    await waitFor(() => expect(requests('GET', depsPath(PORTAL.id)).length).toBeGreaterThan(reads));
  });

  it('error de red al eliminar: resultado no confirmado y relectura', async () => {
    const { user, requests } = await openDetail(`/elements/${PORTAL.id}`, {
      routes: { [`DELETE ${depsPath(PORTAL.id)}/${DB.id}`]: () => { throw new TypeError('Failed to fetch'); } },
    });
    const reads = requests('GET', depsPath(PORTAL.id)).length;
    await user.click(within(depsRegion()).getByRole('button', { name: 'Eliminar la dependencia de «DB-CORE»' }));
    await user.click(screen.getByRole('button', { name: 'Eliminar dependencia' }));
    expect(await within(depsRegion()).findByRole('alert')).toHaveTextContent('No se pudo confirmar si la dependencia se eliminó.');
    expect(requests('DELETE')).toHaveLength(1);
    await waitFor(() => expect(requests('GET', depsPath(PORTAL.id)).length).toBeGreaterThan(reads));
  });

  it('404 al eliminar (ya no existía): mensaje del backend y relectura', async () => {
    const { user, backend } = await openDetail(`/elements/${PORTAL.id}`);
    backend.deps.splice(0, 1); // otro usuario la eliminó
    await user.click(within(depsRegion()).getByRole('button', { name: 'Eliminar la dependencia de «DB-CORE»' }));
    await user.click(screen.getByRole('button', { name: 'Eliminar dependencia' }));
    const alert = await within(depsRegion()).findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo eliminar la dependencia.');
    expect(alert).toHaveTextContent('La dependencia no existe.');
    expect(await within(depsRegion()).findByText('No depende de ningún elemento.')).toBeInTheDocument();
  });
});

describe('Conexiones', () => {
  it('se listan sin dirección desde ambos extremos, con el estado del vecino', async () => {
    const { user } = await openDetail(`/elements/${PORTAL.id}`);
    const item = within(connRegion()).getByRole('listitem');
    expect(within(item).getByRole('link', { name: 'SW-CORE' })).toBeInTheDocument();
    expect(within(item).getByText('Inactivo')).toBeInTheDocument();
    expect(within(item).getByRole('img', { name: 'conectado con' })).toBeInTheDocument();

    await user.click(within(item).getByRole('link', { name: 'SW-CORE' }));
    expect(await screen.findByRole('heading', { level: 1, name: /SW-CORE/ })).toBeInTheDocument();
    expect(await within(await screen.findByRole('region', { name: /^Elementos conectados/ })).findByRole('link', { name: 'Portal Web' })).toBeInTheDocument();
  });

  it('estado vacío', async () => {
    await openDetail(`/elements/${NAS.id}`);
    expect(within(connRegion()).getByText('No tiene conexiones.')).toBeInTheDocument();
  });

  it('crear: lenguaje no dirigido, cuerpo { elementId } y aparece en ambos extremos', async () => {
    const { user, requests, backend } = await openDetail(`/elements/${CACHE.id}`);
    const dialog = await pick(user, connRegion(), 'Agregar conexión', 'db', /DB-CORE/);
    expect(dialog).toHaveTextContent('Conectar Cache Redis con el elemento seleccionado.');
    expect(within(dialog).getByText('«Cache Redis» y «DB-CORE» quedarán conectados.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Conectar' }));
    expect(await within(connRegion()).findByText('«Cache Redis» y «DB-CORE» están conectados.')).toBeInTheDocument();
    expect(requests('POST', connPath(CACHE.id)).map((r) => r.body)).toEqual([{ elementId: DB.id }]);
    expect(backend.conns).toContainEqual([DB.id, CACHE.id]);
    await user.click(await within(connRegion()).findByRole('link', { name: 'DB-CORE' }));
    expect(await within(await screen.findByRole('region', { name: /^Elementos conectados/ })).findByRole('link', { name: 'Cache Redis' })).toBeInTheDocument();
  });

  it('eliminar con un elemento inactivo: «entre ambos elementos», sin borrar ninguno', async () => {
    const { user, requests, backend } = await openDetail(`/elements/${PORTAL.id}`);
    await user.click(within(connRegion()).getByRole('button', { name: 'Eliminar la conexión con «SW-CORE»' }));
    const dialog = screen.getByRole('alertdialog', { name: '¿Eliminar la conexión?' });
    expect(dialog).toHaveTextContent('Se eliminará la conexión entre Portal Web y SW-CORE.');
    expect(dialog).toHaveTextContent('ninguno de los dos elementos se elimina');
    await user.click(within(dialog).getByRole('button', { name: 'Eliminar conexión' }));
    expect(await within(connRegion()).findByText('Se eliminó la conexión entre «Portal Web» y «SW-CORE».')).toBeInTheDocument();
    expect(requests('DELETE', `${connPath(PORTAL.id)}/${SW.id}`)).toHaveLength(1);
    expect(backend.conns).toEqual([]);
    expect(backend.items.find((e) => e.id === SW.id).status).toBe('inactive');
  });

  it('duplicado: ya conectado no seleccionable; un 409 del backend se muestra', async () => {
    const { user } = await openDetail(`/elements/${DB.id}`, {
      connections: [[DB.id, CACHE.id]],
      routes: { [`POST ${connPath(DB.id)}`]: () => jsonResponse(409, { status: 'error', message: 'Los elementos ya están conectados.' }) },
    });
    await user.click(within(connRegion()).getByRole('button', { name: 'Agregar conexión' }));
    const dialog = screen.getByRole('dialog', { name: 'Agregar conexión' });
    expect(await within(dialog).findByRole('radio', { name: /Cache Redis.*Ya conectado/ })).toBeDisabled();
    await user.click(within(dialog).getByRole('radio', { name: /NAS-01/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Conectar' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Los elementos ya están conectados.');
  });

  it('autorrelación rechazada por el backend (400)', async () => {
    const { user } = await openDetail(`/elements/${DB.id}`, {
      routes: { [`POST ${connPath(DB.id)}`]: () => jsonResponse(400, { status: 'error', message: 'Un elemento no puede conectarse consigo mismo.' }) },
    });
    const dialog = await pick(user, connRegion(), 'Agregar conexión', '', /NAS-01/);
    await user.click(within(dialog).getByRole('button', { name: 'Conectar' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Un elemento no puede conectarse consigo mismo.');
  });

  it('elemento actual inactivo: sin altas, con sus relaciones visibles y eliminables', async () => {
    await openDetail(`/elements/${SW.id}`);
    expect(screen.getByRole('note')).toHaveTextContent('El elemento está inactivo: no admite relaciones nuevas');
    expect(within(connRegion()).getByRole('button', { name: 'Agregar conexión' })).toBeDisabled();
    expect(within(depsRegion()).getByRole('button', { name: 'Agregar dependencia' })).toBeDisabled();
    expect(within(connRegion()).getByRole('button', { name: 'Eliminar la conexión con «Portal Web»' })).toBeEnabled();
  });

  it('desactivar el elemento conserva y muestra sus relaciones; los listados se releen', async () => {
    const { user, requests } = await openDetail(`/elements/${PORTAL.id}`);
    const reads = requests('GET', connPath(PORTAL.id)).length;
    await user.click(within(screen.getByRole('group', { name: 'Acciones del elemento' })).getByRole('button', { name: 'Desactivar' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Desactivar' }));
    expect(await screen.findByText('«Portal Web» se ha desactivado.')).toBeInTheDocument();
    await waitFor(() => expect(requests('GET', connPath(PORTAL.id)).length).toBeGreaterThan(reads));
    expect(within(connRegion()).getByRole('link', { name: 'SW-CORE' })).toBeInTheDocument();
    expect(within(depsRegion()).getByRole('link', { name: 'DB-CORE' })).toBeInTheDocument();
    expect(within(connRegion()).getByRole('button', { name: 'Agregar conexión' })).toBeDisabled();
  });

  it('resultado ambiguo al crear: no confirmado y relectura', async () => {
    const { user, requests } = await openDetail(`/elements/${CACHE.id}`, {
      routes: { [`POST ${connPath(CACHE.id)}`]: () => { throw new TypeError('Failed to fetch'); } },
    });
    const dialog = await pick(user, connRegion(), 'Agregar conexión', '', /NAS-01/);
    await user.click(within(dialog).getByRole('button', { name: 'Conectar' }));
    const alert = await within(connRegion()).findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo confirmar si la conexión se creó.');
    expect(alert).toHaveTextContent('puede no reflejar todavía esta operación');
    expect(requests('POST', connPath(CACHE.id))).toHaveLength(1);
  });
});

describe('Selector de elementos', () => {
  it('busca con los parámetros admitidos: solo activos, sin el actual, ordenado por nombre y paginado', async () => {
    const { user, requests } = await openDetail(`/elements/${PORTAL.id}`);
    await user.click(within(depsRegion()).getByRole('button', { name: 'Agregar dependencia' }));
    const dialog = screen.getByRole('dialog', { name: 'Agregar dependencia' });
    const radios = await within(dialog).findAllByRole('radio');
    expect(radios.map((r) => r.closest('label').querySelector('span').textContent)).toEqual(['Cache Redis', 'DB-CORE', 'NAS-01']);
    expect(within(dialog).queryByRole('radio', { name: /Portal Web/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('radio', { name: /SW-CORE/ })).not.toBeInTheDocument();

    await user.type(within(dialog).getByRole('searchbox', { name: 'Elemento requerido' }), 'NAS');
    await waitFor(() => expect(within(dialog).getAllByRole('radio')).toHaveLength(1));
    const search = requests('GET', '/api/elements').at(-1).url.searchParams;
    expect(Object.fromEntries(search)).toEqual({ page: '1', limit: '10', status: 'active', search: 'NAS', sortBy: 'name', sortOrder: 'asc' });
    expect(within(dialog).getByRole('status')).toHaveTextContent('1 elemento encontrado.');
  });

  it('carga, sin resultados y error con reintento', async () => {
    const gate = deferred();
    let fail = false;
    const backend = createElementsBackend([PORTAL, DB]);
    const { user } = await openDetail(`/elements/${PORTAL.id}`, {
      routes: {
        '/api/elements': async (url, init) => {
          if (url.searchParams.get('search') === 'lento') await gate.promise;
          if (fail) return jsonResponse(500, { status: 'error', message: 'Error interno del servidor.' });
          return backend.handler(url, init);
        },
      },
    });
    await user.click(within(depsRegion()).getByRole('button', { name: 'Agregar dependencia' }));
    const dialog = screen.getByRole('dialog', { name: 'Agregar dependencia' });
    const box = within(dialog).getByRole('searchbox');
    await within(dialog).findByRole('radio', { name: /DB-CORE/ });

    await user.type(box, 'zzz');
    expect(await within(dialog).findByText('No hay otros elementos activos que coincidan con «zzz».')).toBeInTheDocument();

    await user.clear(box);
    await user.type(box, 'lento');
    await waitFor(() => expect(within(dialog).getByRole('status')).toHaveTextContent('Buscando elementos…'));
    gate.resolve();

    fail = true;
    await user.clear(box);
    await user.type(box, 'db');
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('El servidor no pudo completar la operación.');
    fail = false;
    await user.click(within(alert).getByRole('button', { name: 'Reintentar' }));
    expect(await within(dialog).findByRole('radio', { name: /DB-CORE/ })).toBeInTheDocument();
  });

  it('accesible: foco inicial en la búsqueda, Escape cierra y el foco vuelve al botón', async () => {
    const { user } = await openDetail(`/elements/${PORTAL.id}`);
    const open = within(depsRegion()).getByRole('button', { name: 'Agregar dependencia' });
    await user.click(open);
    const dialog = screen.getByRole('dialog', { name: 'Agregar dependencia' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByRole('searchbox', { name: 'Elemento requerido' })).toHaveFocus();
    expect(within(dialog).getByRole('searchbox')).toHaveAccessibleDescription('Solo se muestran elementos activos. El elemento actual no aparece.');
    expect(within(dialog).getByRole('button', { name: 'Agregar dependencia' })).toBeDisabled();
    const option = await within(dialog).findByRole('radio', { name: /NAS-01.*Almacenamiento.*Activo/ });
    option.focus();
    await user.keyboard(' ');
    expect(option).toBeChecked();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(open).toHaveFocus();
  });
});

describe('Integración en el detalle', () => {
  it('navegar a un elemento relacionado conserva el contexto del inventario', async () => {
    const { user } = await openDetail(`/elements/${PORTAL.id}`, { state: { fromSearch: '?kind=application' } });
    await user.click(within(depsRegion()).getByRole('link', { name: 'DB-CORE' }));
    expect(await screen.findByRole('heading', { level: 1, name: /DB-CORE/ })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(`/elements/${DB.id}`);
    await user.click(screen.getByRole('link', { name: 'Volver a elementos' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/elements?kind=application');
  });

  it('modo edición: las relaciones se ven pero no se pueden gestionar hasta guardar o cancelar', async () => {
    const { user } = await openDetail(`/elements/${PORTAL.id}`);
    await user.click(screen.getByRole('button', { name: 'Editar' }));
    expect(screen.getByRole('note')).toHaveTextContent('Guarda o cancela los cambios del elemento para gestionar sus relaciones.');
    expect(within(depsRegion()).getByRole('button', { name: 'Agregar dependencia' })).toBeDisabled();
    expect(within(depsRegion()).getByRole('button', { name: 'Eliminar la dependencia de «DB-CORE»' })).toBeDisabled();
    expect(within(connRegion()).getByRole('button', { name: 'Eliminar la conexión con «SW-CORE»' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(within(depsRegion()).getByRole('button', { name: 'Agregar dependencia' })).toBeEnabled();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('estado de carga de los listados', async () => {
    const gate = deferred();
    const backend = createElementsBackend([PORTAL]);
    setup(`/elements/${PORTAL.id}`, {
      routes: { [depsPath(PORTAL.id)]: async (url, init) => { await gate.promise; return backend.handler(url, init); } },
    });
    await screen.findByRole('heading', { level: 1 });
    expect(within(depsRegion()).getByRole('status', { name: 'Cargando relaciones' })).toBeInTheDocument();
    expect(within(depsRegion()).getByRole('button', { name: 'Agregar dependencia' })).toBeDisabled();
    gate.resolve();
    expect(await within(depsRegion()).findByText('No depende de ningún elemento.')).toBeInTheDocument();
  });

  it('error al cargar un listado: mensaje y reintento', async () => {
    let fail = true;
    const backend = createElementsBackend([PORTAL]);
    const { user } = setup(`/elements/${PORTAL.id}`, {
      routes: { [connPath(PORTAL.id)]: (url, init) => (fail ? jsonResponse(500, { status: 'error', message: 'Error interno del servidor.' }) : backend.handler(url, init)) },
    });
    const alert = await within(await screen.findByRole('region', { name: /^Elementos conectados/ })).findByRole('alert');
    expect(alert).toHaveTextContent('No se pudieron cargar las conexiones. El servidor no pudo completar la operación.');
    fail = false;
    await user.click(within(alert).getByRole('button', { name: 'Reintentar' }));
    expect(await within(connRegion()).findByText('No tiene conexiones.')).toBeInTheDocument();
  });

  it('sin solicitudes duplicadas: doble clic al crear y al eliminar envía una sola petición', async () => {
    const createGate = deferred();
    const deleteGate = deferred();
    let backendRef;
    const { user, requests, backend } = await openDetail(`/elements/${PORTAL.id}`, {
      routes: {
        [`POST ${depsPath(PORTAL.id)}`]: async (url, init) => { await createGate.promise; return backendRef.handler(url, init); },
        [`DELETE ${connPath(PORTAL.id)}/${SW.id}`]: async (url, init) => { await deleteGate.promise; return backendRef.handler(url, init); },
      },
    });
    backendRef = backend;

    const dialog = await pick(user, depsRegion(), 'Agregar dependencia', '', /NAS-01/);
    const submit = within(dialog).getByRole('button', { name: 'Agregar dependencia' });
    await user.dblClick(submit);
    expect(within(dialog).getByRole('button', { name: 'Agregando…' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    createGate.resolve();
    await within(depsRegion()).findByText('«Portal Web» depende ahora de «NAS-01».');
    expect(requests('POST', depsPath(PORTAL.id))).toHaveLength(1);

    await user.click(within(connRegion()).getByRole('button', { name: 'Eliminar la conexión con «SW-CORE»' }));
    await user.dblClick(screen.getByRole('button', { name: 'Eliminar conexión' }));
    expect(screen.getByRole('button', { name: 'Eliminando…' })).toBeDisabled();
    expect(within(depsRegion()).getByRole('button', { name: 'Agregar dependencia' })).toBeEnabled();
    expect(within(connRegion()).getByRole('button', { name: 'Agregar conexión' })).toBeDisabled();
    deleteGate.resolve();
    await within(connRegion()).findByText('Se eliminó la conexión entre «Portal Web» y «SW-CORE».');
    expect(requests('DELETE')).toHaveLength(1);
  });

  it('500 al eliminar: error con el mensaje genérico del cliente y la relación sigue visible', async () => {
    const { user } = await openDetail(`/elements/${PORTAL.id}`, {
      routes: { [`DELETE ${connPath(PORTAL.id)}/${SW.id}`]: () => jsonResponse(500, { status: 'error', message: 'Error interno del servidor.' }) },
    });
    await user.click(within(connRegion()).getByRole('button', { name: 'Eliminar la conexión con «SW-CORE»' }));
    await user.click(screen.getByRole('button', { name: 'Eliminar conexión' }));
    const alert = await within(connRegion()).findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo eliminar la conexión.');
    expect(alert).toHaveTextContent('El servidor no pudo completar la operación.');
    expect(within(connRegion()).getByRole('link', { name: 'SW-CORE' })).toBeInTheDocument();
  });
});

describe('Foco tras eliminar una relación', () => {
  const depsHeading = () => screen.getByRole('heading', { level: 3, name: /^Este elemento depende de/ });
  const connHeading = () => screen.getByRole('heading', { level: 3, name: /^Elementos conectados/ });

  it('los encabezados admiten foco programático sin entrar en el orden de Tab', async () => {
    await openDetail(`/elements/${PORTAL.id}`);
    expect(depsHeading()).toHaveAttribute('tabindex', '-1');
    expect(connHeading()).toHaveAttribute('tabindex', '-1');
  });

  it('cancelar: el foco vuelve al botón que abrió la confirmación', async () => {
    const { user } = await openDetail(`/elements/${PORTAL.id}`);
    const button = within(depsRegion()).getByRole('button', { name: 'Eliminar la dependencia de «DB-CORE»' });
    await user.click(button);
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('eliminar una dependencia (la última fila): el foco pasa al encabezado de dependencias', async () => {
    const { user } = await openDetail(`/elements/${PORTAL.id}`);
    await user.click(within(depsRegion()).getByRole('button', { name: 'Eliminar la dependencia de «DB-CORE»' }));
    await user.click(screen.getByRole('button', { name: 'Eliminar dependencia' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(within(depsRegion()).getByText('No depende de ningún elemento.')).toBeInTheDocument();
    expect(depsHeading()).toHaveFocus();
  });

  it('eliminar una conexión con otras filas: el foco pasa al encabezado de conexiones', async () => {
    const { user } = await openDetail(`/elements/${PORTAL.id}`, { connections: [[PORTAL.id, SW.id], [PORTAL.id, CACHE.id]] });
    await user.click(within(connRegion()).getByRole('button', { name: 'Eliminar la conexión con «SW-CORE»' }));
    await user.click(screen.getByRole('button', { name: 'Eliminar conexión' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(within(connRegion()).queryByRole('link', { name: 'SW-CORE' })).not.toBeInTheDocument();
    expect(within(connRegion()).getByRole('link', { name: 'Cache Redis' })).toBeInTheDocument();
    expect(connHeading()).toHaveFocus();
  });

  it('eliminar la última conexión: el destino alternativo sigue funcionando con la lista vacía', async () => {
    const { user } = await openDetail(`/elements/${PORTAL.id}`);
    await user.click(within(connRegion()).getByRole('button', { name: 'Eliminar la conexión con «SW-CORE»' }));
    await user.click(screen.getByRole('button', { name: 'Eliminar conexión' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(within(connRegion()).getByText('No tiene conexiones.')).toBeInTheDocument();
    expect(connHeading()).toHaveFocus();
  });

  it('404 al eliminar (la relación ya no existía y la fila desaparece): el foco pasa al encabezado', async () => {
    const { user, backend } = await openDetail(`/elements/${PORTAL.id}`);
    backend.conns.splice(0, 1);
    await user.click(within(connRegion()).getByRole('button', { name: 'Eliminar la conexión con «SW-CORE»' }));
    await user.click(screen.getByRole('button', { name: 'Eliminar conexión' }));
    await within(connRegion()).findByText('La conexión no existe.');
    expect(await within(connRegion()).findByText('No tiene conexiones.')).toBeInTheDocument();
    expect(connHeading()).toHaveFocus();
  });

  it('la eliminación falla y la fila sigue: el foco vuelve a su botón', async () => {
    const { user } = await openDetail(`/elements/${PORTAL.id}`, {
      routes: { [`DELETE ${connPath(PORTAL.id)}/${SW.id}`]: () => jsonResponse(500, { status: 'error', message: 'Error interno del servidor.' }) },
    });
    const button = within(connRegion()).getByRole('button', { name: 'Eliminar la conexión con «SW-CORE»' });
    await user.click(button);
    await user.click(screen.getByRole('button', { name: 'Eliminar conexión' }));
    await within(connRegion()).findByText('No se pudo eliminar la conexión.');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });
});

describe('Foco tras una eliminación ambigua', () => {
  const connHeading = () => screen.getByRole('heading', { level: 3, name: /^Elementos conectados/ });
  const deletePath = `DELETE ${connPath(PORTAL.id)}/${SW.id}`;

  /**
   * Baja sin respuesta. `applied`: el backend la aplicó antes de perderse la
   * respuesta. `gate`: retiene las relecturas del listado de conexiones.
   */
  async function ambiguousDelete({ applied, gate }) {
    const backendRef = createGraphBackend();
    let reads = 0;
    const ctx = await openDetail(`/elements/${PORTAL.id}`, {
      backend: backendRef,
      routes: {
        [deletePath]: (url, init) => {
          if (applied) backendRef.handler(url, init);
          throw new TypeError('Failed to fetch');
        },
        [connPath(PORTAL.id)]: async (url, init) => {
          reads += 1;
          if (gate && reads > 1) await gate.promise;
          return backendRef.handler(url, init);
        },
      },
    });
    const button = within(connRegion()).getByRole('button', { name: 'Eliminar la conexión con «SW-CORE»' });
    await ctx.user.click(button);
    await ctx.user.click(screen.getByRole('button', { name: 'Eliminar conexión' }));
    const alert = await within(connRegion()).findByRole('alert');
    return { ...ctx, button, alert };
  }

  const expectUnconfirmed = (alert) => {
    expect(alert).toHaveTextContent('No se pudo confirmar si la conexión se eliminó.');
    expect(alert).toHaveTextContent('puede no reflejar todavía esta operación');
    expect(alert).not.toHaveTextContent('Se eliminó la conexión');
  };

  it('relación ausente tras la relectura: foco al encabezado; el resultado sigue sin confirmar y sin reintento', async () => {
    const { alert, requests } = await ambiguousDelete({ applied: true });
    expect(await within(connRegion()).findByText('No tiene conexiones.')).toBeInTheDocument();
    await waitFor(() => expect(connHeading()).toHaveFocus());
    expectUnconfirmed(within(connRegion()).getByRole('alert'));
    expect(alert).toBeInTheDocument();
    expect(requests('DELETE')).toHaveLength(1);
  });

  it('espera a que termine la relectura antes de mover el foco', async () => {
    const gate = deferred();
    const { button, requests } = await ambiguousDelete({ applied: true, gate });
    // Relectura en curso: el foco sigue en el botón de la fila, que todavía existe.
    await waitFor(() => expect(requests('GET', connPath(PORTAL.id)).length).toBe(2));
    expect(button).toHaveFocus();
    gate.resolve();
    expect(await within(connRegion()).findByText('No tiene conexiones.')).toBeInTheDocument();
    await waitFor(() => expect(connHeading()).toHaveFocus());
    expect(requests('DELETE')).toHaveLength(1);
  });

  it('relación presente tras la relectura: el foco se conserva en el botón', async () => {
    const { button, alert, requests } = await ambiguousDelete({ applied: false });
    await waitFor(() => expect(requests('GET', connPath(PORTAL.id)).length).toBe(2));
    await waitFor(() => expect(connRegion()).toHaveAttribute('aria-busy', 'false'));
    expect(within(connRegion()).getByRole('link', { name: 'SW-CORE' })).toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(connHeading()).not.toHaveFocus();
    expectUnconfirmed(alert);
    expect(requests('DELETE')).toHaveLength(1);
  });

  it('si el usuario mueve el foco durante la relectura, no se lo quita', async () => {
    const gate = deferred();
    const { user, button, requests } = await ambiguousDelete({ applied: true, gate });
    await waitFor(() => expect(requests('GET', connPath(PORTAL.id)).length).toBe(2));
    expect(button).toHaveFocus();
    const other = within(depsRegion()).getByRole('button', { name: 'Agregar dependencia' });
    other.focus();
    await user.keyboard('{Shift}'); // interacción del usuario sin efectos
    gate.resolve();
    expect(await within(connRegion()).findByText('No tiene conexiones.')).toBeInTheDocument();
    await waitFor(() => expect(connRegion()).toHaveAttribute('aria-busy', 'false'));
    expect(other).toHaveFocus();
    expect(connHeading()).not.toHaveFocus();
    expectUnconfirmed(within(connRegion()).getByRole('alert'));
    expect(requests('DELETE')).toHaveLength(1);
  });
});
