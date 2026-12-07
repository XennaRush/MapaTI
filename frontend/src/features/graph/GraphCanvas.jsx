import cytoscape from 'cytoscape';
import { useEffect, useImperativeHandle, useRef } from 'react';

import { kindLabel, statusLabel } from '../../utils/format.js';
import { impactRole, roleText } from '../impact/impactModel.js';
import { CONNECTED_TO, DEPENDS_ON } from './graphModel.js';
import styles from './graph.module.css';

/**
 * Lienzo Cytoscape.js del explorador. Es el ÚNICO módulo que instancia
 * Cytoscape; el estado vive en useGraphExplorer y aquí solo se refleja.
 *
 * - La instancia se crea una vez por montaje (useRef + useEffect). Al
 *   desmontar se retiran sus oyentes (cy.destroy() no los quita del emisor)
 *   y se destruye con cy.destroy(). Compatible con StrictMode: el montaje
 *   doble de desarrollo crea y limpia una instancia y deja una sola viva.
 * - Sincronización incremental: se añaden, actualizan o retiran solo los
 *   elementos que cambian; los nodos existentes conservan su posición.
 * - Distribución: `breadthfirst` circular desde la raíz, recorrido no dirigido
 *   (los anillos son distancia de exploración, no profundidad de impacto). Se
 *   ejecuta completa al empezar, en la primera expansión y al pedir
 *   «Reorganizar». En las demás expansiones, los nodos nuevos se colocan
 *   alrededor del nodo explorado, sin mover los demás.
 * - Filtros: clase `hidden` (display: none). No altera el grafo.
 * - Overlay de impacto (`impact`: índice de impactLookup o null): clases
 *   `impact-analyzed`, `impact-direct`, `impact-indirect` e `impact-none` y
 *   una línea más en la etiqueta. Su efecto solo cambia esas clases y la
 *   etiqueta, sobre la misma instancia: no crea ni quita elementos, no toca
 *   las aristas, no mueve nodos ni ejecuta la distribución. Los nodos que se
 *   añadan después (al expandir) se clasifican con el mismo índice.
 * - `ref` expone los controles de vista: zoomIn, zoomOut, fit, centerRoot, relayout.
 */

const COLORS = {
  text: '#13202d',
  muted: '#5b6b7b',
  surface: '#ffffff',
  surfaceMuted: '#f3f5f8',
  border: '#8293a3',
  accent: '#1f9d8f',
  accentStrong: '#167a6f',
  accentSoft: '#e3f4f1',
  dependency: '#2b3f55',
  danger: '#c2412d',
  dangerSoft: '#fbe9e6',
  warning: '#a86206',
  warningSoft: '#fdf1df',
  analyzed: '#13202d',
};

export const GRAPH_STYLE = [
  {
    selector: 'node',
    style: {
      shape: 'round-rectangle',
      width: 168,
      height: 54,
      'background-color': COLORS.surface,
      'border-width': 1.5,
      'border-color': COLORS.border,
      label: 'data(label)',
      'text-wrap': 'wrap',
      'text-max-width': 156,
      'text-valign': 'center',
      'text-halign': 'center',
      'font-size': 11,
      'font-family': 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
      color: COLORS.text,
    },
  },
  { selector: 'node.expanded', style: { 'background-color': COLORS.accentSoft } },
  // Inactivo: estado administrativo, no fallo. Borde discontinuo y texto atenuado (además del texto «Inactivo»).
  { selector: 'node.inactive', style: { 'border-style': 'dashed', 'background-color': COLORS.surfaceMuted, color: COLORS.muted } },
  { selector: 'node.root', style: { 'border-style': 'double', 'border-width': 6, 'border-color': COLORS.accentStrong, 'font-weight': 600 } },
  { selector: 'node.loading', style: { opacity: 0.6 } },
  { selector: 'node.error', style: { 'border-color': COLORS.danger, 'border-width': 3 } },
  {
    selector: 'edge',
    style: { width: 2, 'curve-style': 'bezier', 'line-cap': 'round' },
  },
  // DEPENDS_ON: línea continua con flecha de dependiente a requerido.
  {
    selector: `edge[type = "${DEPENDS_ON}"]`,
    style: {
      'line-style': 'solid',
      'line-color': COLORS.dependency,
      'target-arrow-shape': 'triangle',
      'target-arrow-color': COLORS.dependency,
      'arrow-scale': 1.2,
    },
  },
  // CONNECTED_TO: línea discontinua, sin flechas.
  {
    selector: `edge[type = "${CONNECTED_TO}"]`,
    style: {
      'line-style': 'dashed',
      'line-dash-pattern': [7, 5],
      'line-color': COLORS.accent,
      'source-arrow-shape': 'none',
      'target-arrow-shape': 'none',
    },
  },
  // Overlay de impacto. Además del color: forma (analizado), grosor y tipo de borde, opacidad y texto en la etiqueta.
  { selector: 'node.impact-none', style: { opacity: 0.45 } },
  {
    selector: 'node.impact-analyzed',
    style: { shape: 'cut-rectangle', 'background-color': COLORS.analyzed, color: '#ffffff', 'border-color': COLORS.danger, 'border-width': 4, 'font-weight': 700 },
  },
  { selector: 'node.impact-direct', style: { 'background-color': COLORS.dangerSoft, 'border-color': COLORS.danger, 'border-style': 'solid', 'border-width': 4 } },
  { selector: 'node.impact-indirect', style: { 'background-color': COLORS.warningSoft, 'border-color': COLORS.warning, 'border-style': 'dotted', 'border-width': 3 } },
  {
    selector: '.selected',
    style: { 'overlay-color': COLORS.accent, 'overlay-opacity': 0.18, 'overlay-padding': 8 },
  },
  { selector: 'node.selected', style: { 'border-color': COLORS.accentStrong, 'border-width': 3 } },
  { selector: 'node.root.selected', style: { 'border-width': 7 } },
  { selector: 'edge.selected', style: { width: 4 } },
  { selector: '.hidden', style: { display: 'none' } },
];

export const LAYOUT_OPTIONS = Object.freeze({
  name: 'breadthfirst',
  circle: true,
  directed: false,
  spacingFactor: 1.4,
  padding: 40,
  animate: false,
  fit: true,
  avoidOverlap: true,
});

/**
 * Etiqueta del nodo: nombre, tipo y estado (y «Raíz»). Con overlay de
 * impacto, una línea más con su clasificación («Elemento analizado»,
 * «Impacto directo · Nivel 1»…). No depende solo del color.
 */
export function nodeLabel(node, impact = null) {
  const meta = `${kindLabel(node.kind)} · ${statusLabel(node.status)}`;
  const label = node.isRoot ? `${node.name}\n${meta} · Raíz` : `${node.name}\n${meta}`;
  const role = impactRole(impact, node.id);
  return role && role !== 'none' ? `${label}\n${roleText(role, impact.byId[node.id]?.depth)}` : label;
}

export const IMPACT_CLASSES = Object.freeze(['impact-analyzed', 'impact-direct', 'impact-indirect', 'impact-none']);

/** Clase del overlay de impacto de un nodo, o null sin overlay. */
export function impactClass(impact, id) {
  const role = impactRole(impact, id);
  return role ? `impact-${role}` : null;
}

function nodeClasses(node, { expanded, loading, error, impact }) {
  return [
    node.isRoot && 'root',
    node.status === 'inactive' && 'inactive',
    expanded && 'expanded',
    loading && 'loading',
    error && 'error',
    impactClass(impact, node.id),
  ].filter(Boolean);
}

const NODE_SPACING = 200; // separación mínima entre nodos nuevos a lo largo del arco
const CLEARANCE = { x: 180, y: 70 }; // caja que no debe pisar un nodo ya colocado

/**
 * Coloca los nodos nuevos en un arco alrededor del ancla, alejándose de la
 * raíz, sin mover los que ya estaban. El radio crece con el número de nodos
 * para separarlos; si un nodo cae sobre otro ya colocado, se aleja por su
 * mismo radio hasta encontrar hueco (con un máximo de intentos).
 */
function placeAround(cy, anchorId, rootId, ids) {
  const anchor = cy.getElementById(anchorId);
  if (anchor.empty() || ids.length === 0) return;
  const center = anchor.position();
  const root = cy.getElementById(rootId);
  const isRoot = anchorId === rootId || root.empty();
  const away = isRoot ? 0 : Math.atan2(center.y - root.position().y, center.x - root.position().x);
  const spread = isRoot ? 2 * Math.PI : Math.PI;
  const radius = Math.max(220, ((ids.length + 1) * NODE_SPACING) / spread);
  const newIds = new Set(ids);
  const occupied = cy.nodes().filter((n) => !newIds.has(n.id())).map((n) => ({ ...n.position() }));
  const collides = (p) => occupied.some((o) => Math.abs(o.x - p.x) < CLEARANCE.x && Math.abs(o.y - p.y) < CLEARANCE.y);
  ids.forEach((id, i) => {
    const angle = isRoot
      ? away + (spread * i) / ids.length
      : away - spread / 2 + (spread * (i + 1)) / (ids.length + 1);
    let r = radius;
    let position = { x: center.x + r * Math.cos(angle), y: center.y + r * Math.sin(angle) };
    for (let attempt = 0; attempt < 12 && collides(position); attempt += 1) {
      r += CLEARANCE.y + 10;
      position = { x: center.x + r * Math.cos(angle), y: center.y + r * Math.sin(angle) };
    }
    cy.getElementById(id).position(position);
    occupied.push(position);
  });
}

export function GraphCanvas({ graph, filters, selection, loading, errors, change, onSelect, ref, description, impact = null }) {
  const containerRef = useRef(null);
  const cyRef = useRef(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  // Los efectos de sincronización y de clases leen el overlay vigente sin depender de él.
  const impactRef = useRef(impact);
  impactRef.current = impact;

  const runLayout = () => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.layout({ ...LAYOUT_OPTIONS, roots: cy.getElementById(graph.rootId) }).run();
  };

  // Crear y destruir la instancia.
  useEffect(() => {
    const cy = cytoscape({
      container: containerRef.current,
      style: GRAPH_STYLE,
      elements: [],
      minZoom: 0.15,
      maxZoom: 3,
      boxSelectionEnabled: false,
      autounselectify: true, // la selección la gestiona React (clase .selected)
    });
    cy.on('tap', 'node', (event) => onSelectRef.current({ type: 'node', id: event.target.id() }));
    cy.on('tap', 'edge', (event) => onSelectRef.current({ type: 'edge', id: event.target.id() }));
    cyRef.current = cy;
    return () => {
      cy.removeAllListeners();
      cy.destroy();
      cyRef.current = null;
    };
  }, []);

  // Sincronizar elementos (incremental).
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => {
      cy.elements().forEach((el) => {
        if (el.isNode() ? !graph.nodes[el.id()] : !graph.edges[el.id()]) el.remove();
      });
      for (const node of Object.values(graph.nodes)) {
        const data = { id: node.id, label: nodeLabel(node, impactRef.current), name: node.name };
        const existing = cy.getElementById(node.id);
        if (existing.empty()) cy.add({ group: 'nodes', data, position: { x: 0, y: 0 } });
        else existing.data(data);
      }
      for (const edge of Object.values(graph.edges)) {
        if (cy.getElementById(edge.id).empty()) {
          cy.add({ group: 'edges', data: { id: edge.id, source: edge.source, target: edge.target, type: edge.type } });
        }
      }
    });
    if (change.layout) runLayout();
    else placeAround(cy, change.anchorId, graph.rootId, change.added);
    // Solo cuando cambia el grafo (change.seq lo acompaña).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, change.seq]);

  // Clases de estado, selección y filtros (sin tocar posiciones).
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => {
      cy.nodes().forEach((el) => {
        const node = graph.nodes[el.id()];
        if (!node) return;
        el.classes(nodeClasses(node, {
          expanded: graph.expanded[node.id],
          loading: loading[node.id],
          error: errors[node.id],
          impact: impactRef.current,
        }));
      });
      cy.edges().forEach((el) => {
        el.classes(filters[el.data('type')] ? [] : ['hidden']);
      });
      if (selection) cy.getElementById(selection.id).addClass('selected');
    });
  }, [graph, filters, selection, loading, errors]);

  // Overlay de impacto: solo sus clases y la etiqueta de cada nodo, en la instancia actual.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => {
      cy.nodes().forEach((el) => {
        const node = graph.nodes[el.id()];
        if (!node) return;
        el.removeClass(IMPACT_CLASSES.join(' '));
        const cls = impactClass(impact, node.id);
        if (cls) el.addClass(cls);
        el.data('label', nodeLabel(node, impact));
      });
    });
    // Solo cuando cambia el overlay: los nodos nuevos reciben su clase en los efectos anteriores.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [impact]);

  useImperativeHandle(ref, () => ({
    zoomIn: () => zoomBy(cyRef.current, 1.25),
    zoomOut: () => zoomBy(cyRef.current, 0.8),
    fit: () => cyRef.current?.fit(cyRef.current.elements(':visible'), 40),
    centerRoot: () => cyRef.current?.center(cyRef.current.getElementById(graph.rootId)),
    relayout: runLayout,
  }));

  return (
    <div
      ref={containerRef}
      className={styles.canvas}
      role="img"
      aria-label={description}
      data-testid="graph-canvas"
    />
  );
}

function zoomBy(cy, factor) {
  if (!cy) return;
  const level = Math.min(cy.maxZoom(), Math.max(cy.minZoom(), cy.zoom() * factor));
  cy.zoom({ level, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
}
