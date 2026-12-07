import { useId } from 'react';
import { Link } from 'react-router';

import { ElementStatusBadge } from '../../components/common/StatusBadge.jsx';
import { ErrorState } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { kindLabel } from '../../utils/format.js';
import { AffectedList, ImpactSummary, ImpactWarnings, RanAt } from '../impact/ImpactResults.jsx';
import styles from './graph.module.css';

/**
 * Análisis de impacto dentro del explorador: la versión en texto del
 * overlay. Separa los afectados que ya están en el mapa (resaltados) de los
 * que no están cargados: estos solo se listan; no se dibujan nodos ni
 * relaciones que el mapa no ha consultado.
 *
 * Las acciones («Volver a analizar», «Limpiar análisis») están siempre en el
 * mismo sitio: no desaparecen mientras se consulta (el foco no se pierde).
 */
export function GraphImpactPanel({ valid, analyzedId, analyzed, impact, current, classification, onSelectNode, onRerun, onClear, headingRef }) {
  const titleId = useId();
  const name = analyzed?.name ?? analyzedId ?? '';
  const httpStatus = impact.error?.status;
  const canRerun = valid && !(impact.failed && (httpStatus === 404 || httpStatus === 400));

  return (
    <section className={`${common.card} ${styles.impactPanel}`} aria-labelledby={titleId} aria-busy={impact.running}>
      <div className={styles.impactHeader}>
        <h2 id={titleId} ref={headingRef} tabIndex={-1} className={styles.sectionTitle}>Análisis de impacto</h2>
        <div className={styles.panelActions} role="group" aria-label="Acciones del análisis de impacto">
          {canRerun && (
            <button
              type="button"
              className={`${common.button} ${common.buttonSmall} ${impact.running ? styles.busy : ''}`}
              aria-disabled={impact.running || undefined}
              onClick={() => {
                if (!impact.running) onRerun();
              }}
            >
              {impact.running ? 'Analizando…' : 'Volver a analizar'}
            </button>
          )}
          <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={onClear}>Limpiar análisis</button>
          {valid && <Link to={`/impact?elementId=${analyzedId}`} className={`${common.button} ${common.buttonSmall}`}>Abrir en Análisis de impacto</Link>}
        </div>
      </div>

      {!valid && (
        <ErrorState
          title="Identificador de análisis no válido"
          error={{ message: 'El parámetro impactId del enlace no es un identificador de elemento válido. Limpia el análisis o elige un nodo y pulsa «Analizar impacto».' }}
        />
      )}

      {valid && (
        <>
          <AnalyzedElement id={analyzedId} element={analyzed} inMap={classification.analyzedInMap} onSelectNode={onSelectNode} />
          {impact.running && <p className={styles.muted}>Analizando el impacto de «{name}»…</p>}
          {!impact.running && impact.failed && (
            <ErrorState
              title={httpStatus === 404 ? 'Elemento no encontrado' : 'No se pudo completar el análisis'}
              error={impact.error}
            />
          )}
          {current && <Result current={current} name={name} ranAt={impact.ranAt} classification={classification} onSelectNode={onSelectNode} />}
        </>
      )}
    </section>
  );
}

function AnalyzedElement({ id, element, inMap, onSelectNode }) {
  return (
    <div className={styles.analyzed}>
      <p className={styles.analyzedLabel}>Elemento analizado</p>
      {element ? (
        <p className={styles.analyzedName}>
          <span className={styles.nodeName}>{element.name}</span>
          <span className={styles.nodeMeta}>
            {kindLabel(element.kind)}
            <ElementStatusBadge status={element.status} />
            <code className={styles.uuid}>{id}</code>
          </span>
        </p>
      ) : (
        <p className={styles.analyzedName}><code className={styles.uuid}>{id}</code></p>
      )}
      {inMap ? (
        <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={() => onSelectNode(id)}>
          Seleccionar en el mapa
        </button>
      ) : (
        <p className={styles.note}>No está en el mapa: explora sus relaciones desde otro elemento para incorporarlo.</p>
      )}
    </div>
  );
}

function Result({ current, name, ranAt, classification, onSelectNode }) {
  if (!current.analyzed) {
    return (
      <>
        <RanAt ranAt={ranAt} />
        <ImpactWarnings result={current} />
        <p className={styles.note}>Sin análisis no se resalta nada en el mapa.</p>
      </>
    );
  }
  const { inMap, outside } = classification;
  return (
    <>
      <RanAt ranAt={ranAt} />
      <ImpactWarnings result={current} />
      <ImpactSummary result={current} name={name} compact />
      <ImpactLegend />
      {current.affected.length === 0 ? (
        <p className={styles.statement}>Ningún elemento depende de «{name}»: no hay afectados.</p>
      ) : (
        <>
          <p className={styles.note}>
            Impacto potencial según las dependencias registradas. La profundidad es el número mínimo de dependencias hasta
            «{name}»; el mapa no muestra necesariamente esas rutas.
          </p>
          <AffectedList
            title="Afectados dentro del mapa"
            items={inMap}
            empty="Ninguno de los afectados está cargado en el mapa."
            actions={(item) => (
              <button
                type="button"
                className={`${common.button} ${common.buttonSmall}`}
                onClick={() => onSelectNode(item.id)}
                aria-label={`Seleccionar «${item.name}» en el mapa`}
              >
                Seleccionar
              </button>
            )}
          />
          <AffectedList title="Afectados fuera del mapa" items={outside} empty="Todos los afectados están en el mapa." />
          {outside.length > 0 && (
            <p className={styles.note}>
              Los afectados fuera del mapa no se dibujan: sus relaciones con los elementos cargados no se han consultado.
              Si los incorporas explorando el mapa, se resaltarán automáticamente.
            </p>
          )}
        </>
      )}
    </>
  );
}

/** Leyenda del overlay: forma, borde y texto, además del color. */
export function ImpactLegend() {
  return (
    <div className={styles.legend} aria-label="Leyenda del análisis de impacto" role="group">
      <span><span className={`${styles.legendNode} ${styles.legendAnalyzed}`} aria-hidden="true" /> Elemento analizado (fondo oscuro, esquinas cortadas)</span>
      <span><span className={`${styles.legendNode} ${styles.legendDirect}`} aria-hidden="true" /> Impacto directo (borde grueso continuo; «Impacto directo · Nivel 1»)</span>
      <span><span className={`${styles.legendNode} ${styles.legendIndirect}`} aria-hidden="true" /> Impacto indirecto (borde punteado; «Impacto indirecto · Nivel n»)</span>
      <span><span className={`${styles.legendNode} ${styles.legendNone}`} aria-hidden="true" /> Sin impacto detectado (atenuado)</span>
    </div>
  );
}
