import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useReducer, useRef } from 'react';

import { useApiClient } from '../../services/api/ApiClientContext.jsx';
import { applyNeighborhood, CONNECTED_TO, createGraph, DEPENDS_ON, resetGraph } from './graphModel.js';
import { fetchNeighborhood, graphKeys } from './neighborhood.js';

/**
 * Estado del explorador para un elemento raíz.
 *
 * - `graph`: nodos y relaciones cargados (graphModel.js).
 * - `selection`: { type: 'node'|'edge', id } o null.
 * - `loading` / `errors`: por nodo. Una expansión en curso de un nodo impide
 *   otra del mismo nodo; las de nodos distintos pueden coexistir.
 * - `filters`: tipos de relación visibles. Es solo un filtro visual: no
 *   cambia el grafo ni hace peticiones.
 * - `change`: último cambio (nodo de anclaje y nodos añadidos), para que el
 *   lienzo coloque los nuevos junto a su vecino sin mover los demás.
 * - `announcement`: texto para la región viva.
 *
 * Expandir = consultar la vecindad del nodo (TanStack Query, clave
 * ['graph', 'neighborhood', id]) e incorporarla. «Explorar» reutiliza la
 * vecindad en caché; «Actualizar» la vuelve a pedir. Ambas se unen a una
 * petición ya en curso de la misma clave. Sin reintentos automáticos, sin
 * sondeo y sin resultados parciales. «Restablecer mapa» cancela las
 * consultas de vecindad en curso, y cualquier resultado anterior que llegue
 * después se descarta (generación): una expansión posterior hace su propia
 * petición en vez de unirse a una abandonada.
 *
 * La caché de vecindades dura lo que la sesión del explorador: se borra al
 * desmontarlo (salir de la página o cambiar de raíz). Así, un mapa nuevo
 * nunca muestra vecindades consultadas antes de cambios hechos en otra
 * pantalla (p. ej. el detalle de un elemento).
 */

const initialState = (root) => ({
  graph: createGraph(root),
  selection: { type: 'node', id: String(root.id).toLowerCase() },
  loading: {},
  errors: {},
  filters: { [DEPENDS_ON]: true, [CONNECTED_TO]: true },
  change: { seq: 0, anchorId: null, added: [], layout: true },
  announcement: '',
});

function without(map, key) {
  const { [key]: _omit, ...rest } = map;
  return rest;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function reducer(state, action) {
  switch (action.type) {
    case 'select':
      return { ...state, selection: action.selection };
    case 'start':
      return { ...state, loading: { ...state.loading, [action.id]: true }, errors: without(state.errors, action.id) };
    case 'fail': {
      const name = state.graph.nodes[action.id]?.name ?? action.id;
      return {
        ...state,
        loading: without(state.loading, action.id),
        errors: { ...state.errors, [action.id]: action.error },
        announcement: `No se pudieron consultar las relaciones de «${name}».`,
      };
    }
    case 'apply': {
      const { graph, added, removed } = applyNeighborhood(state.graph, action.id, action.neighborhood);
      const name = graph.nodes[action.id]?.name ?? action.id;
      const hasRelations = Object.values(graph.edges).some((e) => e.source === action.id || e.target === action.id);
      let announcement;
      if (!hasRelations) announcement = `«${name}» no tiene relaciones.`;
      else {
        announcement = `Relaciones de «${name}»: ${plural(added.nodes.length, 'elemento nuevo', 'elementos nuevos')} y ${plural(added.edges.length, 'relación nueva', 'relaciones nuevas')}.`;
        if (removed.edges.length > 0) announcement += ` ${plural(removed.edges.length, 'relación ya no existe', 'relaciones ya no existen')}.`;
      }
      const selectionGone = state.selection
        && (state.selection.type === 'node' ? !graph.nodes[state.selection.id] : !graph.edges[state.selection.id]);
      return {
        ...state,
        graph,
        loading: without(state.loading, action.id),
        errors: without(state.errors, action.id),
        selection: selectionGone ? { type: 'node', id: action.id } : state.selection,
        // Primera expansión con solo la raíz: distribución completa. Después, solo se colocan los nuevos.
        change: { seq: state.change.seq + 1, anchorId: action.id, added: added.nodes, layout: Object.keys(state.graph.nodes).length <= 1 },
        announcement,
      };
    }
    case 'filter':
      return { ...state, filters: { ...state.filters, [action.edgeType]: action.visible } };
    case 'reset':
      return {
        ...state,
        graph: resetGraph(state.graph),
        selection: { type: 'node', id: state.graph.rootId },
        loading: {},
        errors: {},
        change: { seq: state.change.seq + 1, anchorId: null, added: [], layout: true },
        announcement: 'Mapa restablecido: solo queda el elemento raíz.',
      };
    default:
      return state;
  }
}

export function useGraphExplorer(root) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const [state, dispatch] = useReducer(reducer, root, initialState);
  const generation = useRef(0);
  const inFlight = useRef(new Set());

  useEffect(() => () => queryClient.removeQueries({ queryKey: graphKeys.all }), [queryClient]);

  const expand = async (id, { refresh = false } = {}) => {
    if (inFlight.current.has(id)) return; // misma expansión en curso
    inFlight.current.add(id);
    const gen = generation.current;
    dispatch({ type: 'start', id });
    try {
      const neighborhood = await queryClient.fetchQuery({
        queryKey: graphKeys.neighborhood(id),
        queryFn: ({ signal }) => fetchNeighborhood(client, id, { signal }),
        // Explorar: la vecindad en caché basta. Actualizar: siempre se vuelve a pedir.
        staleTime: refresh ? 0 : Infinity,
        retry: false,
      });
      if (gen === generation.current) dispatch({ type: 'apply', id, neighborhood });
    } catch (error) {
      if (gen === generation.current) dispatch({ type: 'fail', id, error });
    } finally {
      // Tras «Restablecer mapa» el registro ya se vació; no borrar el de una expansión posterior.
      if (gen === generation.current) inFlight.current.delete(id);
    }
  };

  return {
    ...state,
    select: (selection) => dispatch({ type: 'select', selection }),
    expand,
    setFilter: (edgeType, visible) => dispatch({ type: 'filter', edgeType, visible }),
    reset: () => {
      generation.current += 1;
      inFlight.current.clear();
      queryClient.cancelQueries({ queryKey: graphKeys.all });
      dispatch({ type: 'reset' });
    },
  };
}
