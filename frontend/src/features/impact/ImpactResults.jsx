import { useId } from 'react';
import { Link } from 'react-router';

import { Notice } from '../../components/common/Notice.jsx';
import { kindLabel, statusLabel } from '../../utils/format.js';
import { depthText, impactTypeText, inactiveWarning, summarizeImpact, truncatedWarning } from './impactModel.js';
import styles from './impact.module.css';

/**
 * Piezas de presentación del resultado de un análisis de impacto, comunes a
 * la pantalla /impact y al panel del explorador gráfico. Todo en HTML (listas
 * y texto): no dependen del lienzo ni del color.
 */

const timeFormat = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** «Resultado de la ejecución de las HH:MM:SS»: el análisis es una foto de un momento, no un monitoreo. */
export function RanAt({ ranAt }) {
  if (!ranAt) return null;
  return (
    <p className={styles.ranAt}>
      Resultado de la ejecución de las <time dateTime={new Date(ranAt).toISOString()}>{timeFormat.format(ranAt)}</time>.
      No se actualiza solo: vuelve a analizar para consultar el estado actual de las dependencias.
    </p>
  );
}

/**
 * Advertencias del backend, con su mensaje público:
 * - ELEMENT_INACTIVE: no se ejecutó el análisis (no es «0 afectados»).
 * - IMPACT_TRUNCATED: resultado parcial; el total no son todos los afectados.
 */
export function ImpactWarnings({ result }) {
  const inactive = inactiveWarning(result);
  const truncated = truncatedWarning(result);
  return (
    <>
      {!result.analyzed && (
        <Notice tone="warning" title="No se ejecutó el análisis">
          {inactive?.message ?? 'El elemento está inactivo.'} (<code>{inactive?.code ?? 'ELEMENT_INACTIVE'}</code>) Para analizarlo, primero hay que reactivarlo desde su ficha.
        </Notice>
      )}
      {result.analyzed && result.truncated && (
        <Notice tone="warning" title="Resultado parcial">
          {truncated?.message ?? 'Existen dependientes a más niveles que no aparecen en el resultado.'} (<code>{truncated?.code ?? 'IMPACT_TRUNCATED'}</code>)
          {' '}Solo se enumeran los afectados hasta {result.depthLimit} niveles: el total mostrado son los encontrados, no todos los
          existentes. El servicio no indica cuántos elementos quedaron fuera.
        </Notice>
      )}
    </>
  );
}

/** Resumen del análisis ejecutado. No se muestra si no se ejecutó (elemento inactivo). */
export function ImpactSummary({ result, name, compact = false }) {
  const s = summarizeImpact(result);
  if (!s) return null;
  return (
    <div role="group" aria-label="Resumen del análisis">
      <dl className={`${styles.summary} ${compact ? styles.summaryCompact : ''}`}>
        <div><dt>Elemento analizado</dt><dd>{name}</dd></div>
        <div>
          <dt>{s.truncated ? 'Afectados encontrados' : 'Total de afectados'}</dt>
          <dd>{s.total}{s.truncated && <span className={styles.partial}> (resultado parcial)</span>}</dd>
        </div>
        <div><dt>Directos</dt><dd>{s.direct}</dd></div>
        <div><dt>Indirectos</dt><dd>{s.indirect}</dd></div>
        <div><dt>Profundidad máxima encontrada</dt><dd>{s.maxDepth === 0 ? '—' : `${s.maxDepth} ${s.maxDepth === 1 ? 'nivel' : 'niveles'}`}</dd></div>
        <div><dt>Límite del análisis</dt><dd>{s.depthLimit} niveles</dd></div>
      </dl>
    </div>
  );
}

/**
 * Lista de afectados (en el orden del backend). Cada uno: nombre, tipo,
 * estado, clasificación, profundidad e identificador, y un enlace a su ficha.
 * El estado es «Activo» por definición del análisis: solo recorre elementos
 * activos (api-impacto.md, «Elementos activos e inactivos»).
 * `actions(item)` añade acciones propias (p. ej. seleccionar en el mapa).
 */
export function AffectedList({ title, items, empty, actions, headingLevel = 3 }) {
  const id = useId();
  const Heading = `h${headingLevel}`;
  return (
    <section className={styles.group} aria-labelledby={id}>
      <Heading id={id} className={styles.groupTitle}>{title} ({items.length})</Heading>
      {items.length === 0 ? (
        <p className={styles.muted}>{empty}</p>
      ) : (
        <ul className={styles.affectedList}>
          {items.map((item) => (
            <li key={item.id} className={styles.affected}>
              <div className={styles.affectedMain}>
                <span className={styles.affectedName}>{item.name}</span>
                <span className={styles.affectedMeta}>
                  <span>{kindLabel(item.kind)}</span>
                  <span>Estado: {statusLabel('active')}</span>
                  <span className={item.impactType === 'direct' ? styles.tagDirect : styles.tagIndirect}>
                    {impactTypeText(item.impactType)}
                  </span>
                  <span className={styles.depth}>{depthText(item.depth)}</span>
                </span>
                <code className={styles.uuid}>{item.id}</code>
              </div>
              <div className={styles.affectedActions}>
                {actions?.(item)}
                <Link to={`/elements/${item.id}`} className={styles.actionLink} aria-label={`Abrir la ficha de «${item.name}» (${item.id})`}>
                  Abrir detalle
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
