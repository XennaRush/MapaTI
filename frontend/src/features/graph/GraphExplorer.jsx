import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';

import { Icon } from '../../components/common/Icon.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import { ElementStatusBadge } from '../../components/common/StatusBadge.jsx';
import common from '../../components/common/common.module.css';
import { kindLabel, statusLabel } from '../../utils/format.js';
import { isUuid } from '../../utils/uuid.js';
import { useElement } from '../elements/useElements.js';
import { classifyLoaded, describeResult, impactLookup, impactRole, roleText } from '../impact/impactModel.js';
import { useImpactAnalysis } from '../impact/useImpactAnalysis.js';
import { GraphCanvas } from './GraphCanvas.jsx';
import { GraphImpactPanel, ImpactLegend } from './GraphImpactPanel.jsx';
import { CONNECTED_TO, DEPENDS_ON, graphCounts, relationsOf, sortedNodes } from './graphModel.js';
import { useGraphExplorer } from './useGraphExplorer.js';
import styles from './graph.module.css';

/**
 * Explorador de un elemento raíz: lienzo Cytoscape y, con la misma
 * información y acciones, una representación HTML accesible (panel de
 * detalle y lista de elementos del mapa). Solo lectura: no crea ni elimina
 * relaciones (eso se hace en el detalle de cada elemento).
 *
 * Análisis de impacto (`impactId`, de la URL): el mismo hook y la misma API
 * que /impact. El overlay se deriva del resultado y de los nodos cargados en
 * cada render (no se guarda en el estado del mapa): expandir, seleccionar o
 * filtrar no lo alteran, y los nodos nuevos se clasifican solos. «Limpiar
 * análisis» quita `impactId` sin tocar el mapa ni hacer peticiones; «Restablecer
 * mapa» también limpia el análisis.
 */
export function GraphExplorer({ root, impactId = null, onImpactChange = () => {} }) {
  const explorer = useGraphExplorer(root);
  const { graph, selection, loading, errors, filters } = explorer;
  const canvasRef = useRef(null);
  const panelHeadingRef = useRef(null);
  const focusPanel = useRef(false);
  const counts = graphCounts(graph);
  const hiddenEdges = (filters[DEPENDS_ON] ? 0 : counts[DEPENDS_ON]) + (filters[CONNECTED_TO] ? 0 : counts[CONNECTED_TO]);
  const rootNode = graph.nodes[graph.rootId];

  // ----- Análisis de impacto
  const impactValid = impactId !== null && isUuid(impactId);
  const analyzedId = impactValid ? impactId.toLowerCase() : null;
  const impact = useImpactAnalysis(analyzedId, { auto: true });
  // Solo el resultado de la ejecución vigente: ni durante una nueva consulta ni tras un fallo.
  const current = !impact.running && !impact.failed ? impact.data ?? null : null;
  const lookup = useMemo(() => impactLookup(current), [current]);
  const classification = classifyLoaded(current, graph.nodes);
  // Datos del elemento analizado cuando no está en el mapa (GET /api/elements/:id).
  const [external, setExternal] = useState(null);
  const analyzedNode = analyzedId ? graph.nodes[analyzedId] ?? (external?.id === analyzedId ? external : null) : null;
  const [clearedNote, setClearedNote] = useState('');
  const analyzedName = analyzedNode?.name ?? 'el elemento';

  let impactAnnouncement = analyzedId ? '' : clearedNote;
  if (analyzedId && impact.running) impactAnnouncement = `Analizando el impacto de «${analyzedName}»…`;
  else if (analyzedId && current) {
    impactAnnouncement = describeResult(current, analyzedName);
    if (current.analyzed && current.affected.length > 0) {
      impactAnnouncement += ` En el mapa: ${classification.inMap.length}; fuera del mapa: ${classification.outside.length}.`;
    }
  }

  const analyze = (id) => {
    setClearedNote('');
    impact.run(id);
    onImpactChange(id);
  };
  const clearImpact = () => {
    onImpactChange(null);
    setClearedNote('Análisis de impacto retirado. El mapa conserva sus elementos y relaciones.');
    panelHeadingRef.current?.focus();
  };
  const resetMap = () => {
    explorer.reset();
    if (impactId !== null) {
      onImpactChange(null);
      setClearedNote('');
    }
  };
  const selectNode = (id) => {
    focusPanel.current = true;
    explorer.select({ type: 'node', id });
  };
  const impactProps = {
    lookup,
    busyId: impact.running ? analyzedId : null,
    onAnalyze: analyze,
  };

  // Seleccionar desde el panel cambia su contenido: el foco pasa a su encabezado.
  useEffect(() => {
    if (focusPanel.current) {
      focusPanel.current = false;
      panelHeadingRef.current?.focus();
    }
  }, [selection]);

  const selectFromPanel = (next) => {
    focusPanel.current = true;
    explorer.select(next);
  };

  let description = `Mapa de relaciones de «${rootNode.name}»: ${counts.nodes} ${counts.nodes === 1 ? 'elemento' : 'elementos'} y ${counts.edges} ${counts.edges === 1 ? 'relación' : 'relaciones'} cargados. La lista «Elementos del mapa» ofrece la misma información y acciones con el teclado.`;
  if (lookup) {
    description += ` Análisis de impacto de «${analyzedName}» resaltado: ${classification.inMap.length} ${classification.inMap.length === 1 ? 'afectado' : 'afectados'} en el mapa. La sección «Análisis de impacto» lo detalla.`;
  }

  return (
    <div className={styles.explorer}>
      <p role="status" className="visually-hidden" data-testid="graph-announcer">{explorer.announcement}</p>
      <p role="status" className="visually-hidden" data-testid="impact-announcer">{impactAnnouncement}</p>
      {analyzedId && !graph.nodes[analyzedId] && <ExternalElement id={analyzedId} onLoad={setExternal} />}

      <div className={`${common.card} ${styles.toolbar}`}>
        <div className={styles.toolGroup} role="group" aria-label="Controles del mapa">
          <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={() => canvasRef.current?.zoomIn()}>Acercar</button>
          <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={() => canvasRef.current?.zoomOut()}>Alejar</button>
          <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={() => canvasRef.current?.fit()}>Ajustar a la vista</button>
          <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={() => canvasRef.current?.centerRoot()}>Centrar raíz</button>
          <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={() => canvasRef.current?.relayout()}>Reorganizar</button>
          <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={resetMap}>Restablecer mapa</button>
        </div>
        <fieldset className={styles.filters}>
          <legend className={styles.filtersLegend}>Relaciones visibles</legend>
          <label className={styles.filter}>
            <input type="checkbox" checked={filters[DEPENDS_ON]} onChange={(e) => explorer.setFilter(DEPENDS_ON, e.target.checked)} />
            <LegendLine type={DEPENDS_ON} />
            Depende de <code>DEPENDS_ON</code>
          </label>
          <label className={styles.filter}>
            <input type="checkbox" checked={filters[CONNECTED_TO]} onChange={(e) => explorer.setFilter(CONNECTED_TO, e.target.checked)} />
            <LegendLine type={CONNECTED_TO} />
            Conectado con <code>CONNECTED_TO</code>
          </label>
        </fieldset>
        <p className={styles.counter} data-testid="graph-counter">
          {counts.nodes} {counts.nodes === 1 ? 'elemento' : 'elementos'} · {counts.edges} {counts.edges === 1 ? 'relación' : 'relaciones'} cargados
          {hiddenEdges > 0 && <> · {hiddenEdges} {hiddenEdges === 1 ? 'oculta' : 'ocultas'} por filtro</>}
        </p>
      </div>

      <div className={styles.workspace}>
        <section className={`${common.card} ${styles.canvasCard}`} aria-label="Mapa">
          <GraphCanvas
            ref={canvasRef}
            graph={graph}
            filters={filters}
            selection={selection}
            loading={loading}
            errors={errors}
            change={explorer.change}
            onSelect={explorer.select}
            description={description}
            impact={lookup}
          />
          <Legend />
          {lookup && <ImpactLegend />}
          <p className={styles.consistency}>
            El mapa se construye con consultas independientes por elemento: no es una fotografía simultánea de toda la
            infraestructura y puede quedar desactualizado. Usa «Actualizar relaciones» para volver a consultar un elemento.
          </p>
        </section>

        <aside className={`${common.card} ${styles.panel}`} aria-label="Detalle de la selección">
          <SelectionPanel
            explorer={explorer}
            headingRef={panelHeadingRef}
            onSelect={selectFromPanel}
            impact={impactProps}
          />
        </aside>
      </div>

      {impactId !== null && (
        <GraphImpactPanel
          valid={impactValid}
          analyzedId={analyzedId}
          analyzed={analyzedNode}
          impact={impact}
          current={current}
          classification={classification}
          onSelectNode={selectNode}
          onRerun={() => impact.run()}
          onClear={clearImpact}
        />
      )}

      <NodeList explorer={explorer} lookup={lookup} />
    </div>
  );
}

/** Carga el elemento analizado cuando no está en el mapa (para mostrar su nombre, tipo y estado). */
function ExternalElement({ id, onLoad }) {
  const query = useElement(id);
  const { data } = query;
  useEffect(() => {
    if (data) onLoad(data);
  }, [data, onLoad]);
  return null;
}

function LegendLine({ type }) {
  return (
    <svg className={styles.legendLine} width="34" height="12" viewBox="0 0 34 12" aria-hidden="true" focusable="false">
      {type === DEPENDS_ON ? (
        <><path d="M1 6h26" stroke="#2b3f55" strokeWidth="2" /><path d="M25 1.5 33 6l-8 4.5z" fill="#2b3f55" /></>
      ) : (
        <path d="M1 6h32" stroke="#1f9d8f" strokeWidth="2" strokeDasharray="6 4" />
      )}
    </svg>
  );
}

function Legend() {
  return (
    <div className={styles.legend} aria-label="Leyenda" role="group">
      <span><LegendLine type={DEPENDS_ON} /> Depende de (flecha: del dependiente al requerido)</span>
      <span><LegendLine type={CONNECTED_TO} /> Conectado con (sin dirección)</span>
      <span><span className={`${styles.legendNode} ${styles.legendRoot}`} aria-hidden="true" /> Elemento raíz (borde doble)</span>
      <span><span className={`${styles.legendNode} ${styles.legendInactive}`} aria-hidden="true" /> Inactivo (borde discontinuo; estado administrativo)</span>
      <span><span className={`${styles.legendNode} ${styles.legendExpanded}`} aria-hidden="true" /> Relaciones consultadas</span>
    </div>
  );
}

/** Estado de consulta de un nodo, en texto. */
function expansionState(explorer, id) {
  if (explorer.loading[id]) return 'Consultando relaciones…';
  if (explorer.errors[id]) return 'Error al consultar las relaciones';
  return explorer.graph.expanded[id] ? 'Relaciones consultadas' : 'Relaciones sin consultar';
}

/**
 * Explorar / Actualizar / Reintentar las relaciones de un nodo. Es siempre el
 * mismo botón (cambia el texto) y, mientras consulta, se marca con
 * aria-disabled en vez de `disabled`: un botón deshabilitado pierde el foco
 * (regla de corrección del foco de HTML). Así conserva el foco al pasar de
 * «Reintentar» a «Consultando…» y al resultado. Los clics durante la consulta
 * se ignoran (y el hook tampoco admite dos expansiones del mismo nodo).
 */
function ExpandButton({ explorer, node, compact = false }) {
  const busy = Boolean(explorer.loading[node.id]);
  const expanded = Boolean(explorer.graph.expanded[node.id]);
  const failed = Boolean(explorer.errors[node.id]) && !compact;
  const label = busy ? 'Consultando…' : failed ? 'Reintentar' : expanded ? 'Actualizar relaciones' : 'Explorar relaciones';
  return (
    <button
      type="button"
      className={`${common.button} ${compact ? common.buttonSmall : ''} ${(failed || !expanded) && !compact ? common.buttonPrimary : ''} ${busy ? styles.busy : ''}`}
      onClick={() => {
        if (!busy) explorer.expand(node.id, { refresh: expanded || failed });
      }}
      aria-disabled={busy || undefined}
      aria-label={compact ? `${label} de «${node.name}»` : undefined}
    >
      {label}
    </button>
  );
}

function SelectionPanel({ explorer, headingRef, onSelect, impact }) {
  const { graph, selection } = explorer;
  if (!selection) {
    return <p className={styles.muted}>Selecciona un elemento o una relación en el mapa o en la lista.</p>;
  }
  if (selection.type === 'edge') {
    const edge = graph.edges[selection.id];
    if (!edge) return null;
    return <EdgePanel graph={graph} edge={edge} headingRef={headingRef} onSelect={onSelect} />;
  }
  const node = graph.nodes[selection.id];
  if (!node) return null;
  return <NodePanel explorer={explorer} node={node} headingRef={headingRef} onSelect={onSelect} impact={impact} />;
}

function NodePanel({ explorer, node, headingRef, onSelect, impact }) {
  const { graph, filters } = explorer;
  const error = explorer.errors[node.id];
  const relations = relationsOf(graph, node.id);
  const expanded = Boolean(graph.expanded[node.id]);
  const role = impactRole(impact.lookup, node.id);
  return (
    <div className={styles.panelBody}>
      <h2 ref={headingRef} tabIndex={-1} className={styles.panelTitle}>{node.name}</h2>
      <dl className={styles.facts}>
        <dt>Tipo</dt><dd>{kindLabel(node.kind)}</dd>
        <dt>Estado</dt><dd><ElementStatusBadge status={node.status} /></dd>
        <dt>Identificador</dt><dd><code className={styles.uuid}>{node.id}</code></dd>
        <dt>Elemento raíz</dt><dd>{node.isRoot ? 'Sí' : 'No'}</dd>
        <dt>Relaciones</dt><dd>{expansionState(explorer, node.id)}</dd>
        {role && <><dt>Impacto</dt><dd>{roleText(role, impact.lookup.byId[node.id]?.depth)}</dd></>}
      </dl>
      {node.status === 'inactive' && (
        <p className={styles.note}>Inactivo es un estado administrativo: el elemento sigue en el inventario y conserva sus relaciones.</p>
      )}
      {error && (
        <Notice tone="danger" title={`No se pudieron consultar las relaciones de «${node.name}».`}>
          {error.message} El mapa conserva lo que ya estaba cargado.
        </Notice>
      )}
      <div className={styles.panelActions}>
        <ExpandButton explorer={explorer} node={node} />
        <ImpactButton node={node} busy={impact.busyId === node.id} onAnalyze={impact.onAnalyze} />
        <Link to={`/elements/${node.id}`} className={common.button}>Abrir detalle</Link>
      </div>

      <h3 className={styles.panelSubtitle}>Relaciones en el mapa</h3>
      {!expanded && (
        <p className={styles.note}>
          Sus relaciones aún no se han consultado: solo aparecen las descubiertas al explorar otros elementos.
        </p>
      )}
      <RelationGroup
        title="Depende de"
        hidden={!filters[DEPENDS_ON]}
        entries={relations.dependsOn}
        empty="Ninguna dependencia cargada."
        describe={(other) => `«${node.name}» depende de «${other.name}»`}
        onSelect={onSelect}
      />
      <RelationGroup
        title="Dependen de este elemento"
        hidden={!filters[DEPENDS_ON]}
        entries={relations.dependents}
        empty="Ningún dependiente cargado."
        describe={(other) => `«${other.name}» depende de «${node.name}»`}
        onSelect={onSelect}
      />
      <RelationGroup
        title="Conectado con"
        hidden={!filters[CONNECTED_TO]}
        entries={relations.connections}
        empty="Ninguna conexión cargada."
        describe={(other) => `«${node.name}» y «${other.name}» están conectados`}
        onSelect={onSelect}
      />
    </div>
  );
}

function RelationGroup({ title, entries, empty, describe, hidden, onSelect }) {
  const id = useId();
  return (
    <div className={styles.relationGroup} role="group" aria-labelledby={id}>
      <h4 id={id} className={styles.relationTitle}>
        {title} ({entries.length}){hidden && <span className={styles.hiddenTag}> · oculto en el mapa</span>}
      </h4>
      {entries.length === 0 ? (
        <p className={styles.muted}>{empty}</p>
      ) : (
        <ul className={styles.relationList}>
          {entries.map(({ edge, node: other }) => (
            <li key={edge.id}>
              <button type="button" className={styles.linkButton} onClick={() => onSelect({ type: 'node', id: other.id })}>
                {other.name}
              </button>
              <span className={styles.muted}> · {kindLabel(other.kind)} · {statusLabel(other.status)}</span>
              <button
                type="button"
                className={`${common.button} ${common.buttonSmall} ${styles.relationButton}`}
                onClick={() => onSelect({ type: 'edge', id: edge.id })}
                aria-label={`Ver la relación: ${describe(other)}`}
              >
                Ver relación
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EdgePanel({ graph, edge, headingRef, onSelect }) {
  const a = graph.nodes[edge.source];
  const b = graph.nodes[edge.target];
  if (!a || !b) return null;
  const isDependency = edge.type === DEPENDS_ON;
  // CONNECTED_TO: sin origen ni destino; los extremos se listan por nombre.
  const ends = isDependency ? [a, b] : [a, b].sort((x, y) => x.name.localeCompare(y.name) || x.id.localeCompare(y.id));
  return (
    <div className={styles.panelBody}>
      <h2 ref={headingRef} tabIndex={-1} className={styles.panelTitle}>
        {isDependency ? 'Dependencia' : 'Conexión'} <code className={styles.typeTag}>{edge.type}</code>
      </h2>
      {isDependency ? (
        <>
          <p className={styles.statement}>«{a.name}» depende de «{b.name}».</p>
          <p className={styles.note}>
            «{a.name}» (dependiente) necesita a «{b.name}» (requerido) para funcionar: si «{b.name}» falla, «{a.name}»
            puede verse afectado. No al revés.
          </p>
        </>
      ) : (
        <>
          <p className={styles.statement}>«{ends[0].name}» y «{ends[1].name}» están conectados.</p>
          <p className={styles.note}>
            Conectividad física o lógica, sin dirección: no implica que uno dependa del otro ni interviene en el análisis de impacto.
          </p>
        </>
      )}
      <h3 className={styles.panelSubtitle}>Elementos de la relación</h3>
      <ul className={styles.relationList}>
        {ends.map((n, i) => (
          <li key={n.id}>
            {isDependency && <span className={styles.muted}>{i === 0 ? 'Dependiente: ' : 'Requerido: '}</span>}
            <button type="button" className={styles.linkButton} onClick={() => onSelect({ type: 'node', id: n.id })}>{n.name}</button>
            <span className={styles.muted}> · {kindLabel(n.kind)} · {statusLabel(n.status)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * «Analizar impacto» del nodo seleccionado (sea o no la raíz). Como
 * ExpandButton: mientras consulta se marca con aria-disabled y conserva el foco.
 */
function ImpactButton({ node, busy, onAnalyze }) {
  return (
    <button
      type="button"
      className={`${common.button} ${busy ? styles.busy : ''}`}
      onClick={() => {
        if (!busy) onAnalyze(node.id);
      }}
      aria-disabled={busy || undefined}
    >
      <Icon name="impact" size={16} />
      {busy ? 'Analizando…' : 'Analizar impacto'}
    </button>
  );
}

function NodeList({ explorer, lookup }) {
  const titleId = useId();
  const { graph, selection } = explorer;
  return (
    <section className={`${common.card} ${styles.nodeList}`} aria-labelledby={titleId}>
      <h2 id={titleId} className={styles.sectionTitle}>
        <Icon name="elements" size={16} />
        Elementos del mapa
      </h2>
      <p className={styles.muted}>Misma información que el mapa. Selecciona un elemento para ver su detalle y sus relaciones.</p>
      <ul className={styles.nodeItems}>
        {sortedNodes(graph).map((node) => {
          const selected = selection?.type === 'node' && selection.id === node.id;
          return (
            <li key={node.id} className={`${styles.nodeItem} ${selected ? styles.nodeItemSelected : ''}`}>
              <button
                type="button"
                className={styles.nodeSelect}
                aria-pressed={selected}
                onClick={() => explorer.select({ type: 'node', id: node.id })}
              >
                <span className={styles.nodeName}>{node.name}{node.isRoot && <span className={styles.rootTag}> · Raíz</span>}</span>
                <span className={styles.nodeMeta}>
                  {kindLabel(node.kind)} · {statusLabel(node.status)} · {expansionState(explorer, node.id)}
                  {lookup && (
                    <span className={styles.impactText}>
                      <span className="visually-hidden"> · </span>
                      {roleText(impactRole(lookup, node.id), lookup.byId[node.id]?.depth)}
                    </span>
                  )}
                </span>
              </button>
              <ExpandButton explorer={explorer} node={node} compact />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
