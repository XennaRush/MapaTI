import { useId } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';

import { Icon } from '../../components/common/Icon.jsx';
import { ElementStatusBadge } from '../../components/common/StatusBadge.jsx';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { kindLabel } from '../../utils/format.js';
import { isUuid } from '../../utils/uuid.js';
import { ElementSearchPicker } from '../elements/ElementSearchPicker.jsx';
import { useElement } from '../elements/useElements.js';
import { describeResult, mapWithImpact, splitByType, summarizeImpact } from './impactModel.js';
import { AffectedList, ImpactSummary, ImpactWarnings, RanAt } from './ImpactResults.jsx';
import { useImpactAnalysis } from './useImpactAnalysis.js';
import styles from './impact.module.css';

/**
 * /impact: análisis de impacto de un elemento (GET /api/elements/:id/impact).
 * - Sin `elementId`: selector del elemento que presenta la falla.
 * - `?elementId=<uuid>`: se recupera el elemento (GET /api/elements/:id) y se
 *   muestran sus datos. El análisis NO se ejecuta solo: lo pide el usuario.
 * - `elementId` mal formado o inexistente: error y opción de elegir otro.
 */
export function ImpactAnalysisPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const raw = params.get('elementId');

  return (
    <>
      <PageHeader
        title="Análisis de impacto"
        description="Si falla un elemento, ¿qué elementos activos dependen de él, directa o indirectamente? Se recorren las dependencias (DEPENDS_ON) registradas, hasta 10 niveles. Solo consulta: no modifica nada."
        actions={raw !== null && <Link to="/impact" className={common.button}>Cambiar elemento</Link>}
      />
      {raw === null && (
        <ElementSearchPicker
          title="Elige el elemento que presenta la falla"
          description="Busca el componente por su nombre y, si hace falta, filtra por tipo o estado. Si hay nombres repetidos, distínguelos por su identificador. Elegirlo no ejecuta el análisis."
          actionLabel="Seleccionar"
          actionName={(element) => `Seleccionar «${element.name}» (${element.id})`}
          onPick={(element) => navigate(`/impact?elementId=${encodeURIComponent(element.id)}`)}
          withFilters
        />
      )}
      {raw !== null && !isUuid(raw) && (
        <Invalid title="Identificador no válido" error={{ message: 'El enlace no contiene un identificador de elemento válido.' }} />
      )}
      {raw !== null && isUuid(raw) && <ElementLoader key={raw.toLowerCase()} id={raw.toLowerCase()} />}
    </>
  );
}

function ElementLoader({ id }) {
  const query = useElement(id);
  if (query.isPending) {
    return (
      <section className={`${common.card} ${styles.card}`} aria-busy="true" aria-label="Cargando el elemento">
        <Skeleton width="35%" height={18} />
        <Skeleton width="60%" />
      </section>
    );
  }
  if (query.isError) {
    const notFound = query.error.status === 404;
    return (
      <Invalid
        title={notFound ? 'Elemento no encontrado' : 'No se pudo cargar el elemento'}
        error={query.error}
        onRetry={notFound || query.error.status === 400 ? undefined : () => query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  return <ImpactAnalysis element={query.data} />;
}

function Invalid({ title, error, onRetry, retrying }) {
  return (
    <section className={common.card}>
      <ErrorState title={title} error={error} onRetry={onRetry} retrying={retrying} />
      <div className={styles.invalidActions}>
        <Link to="/impact" className={`${common.button} ${common.buttonPrimary}`}>Elegir otro elemento</Link>
      </div>
    </section>
  );
}

/** Texto para la región viva: proceso, resultado o fallo de la ejecución actual. */
function announcementFor(impact, name) {
  if (impact.running) return `Analizando el impacto de «${name}»…`;
  if (impact.failed) return `No se pudo completar el análisis de «${name}».`;
  if (impact.data) return describeResult(impact.data, name);
  return '';
}

function ImpactAnalysis({ element }) {
  const impact = useImpactAnalysis(element.id);
  const elementTitleId = useId();
  const resultTitleId = useId();
  const { data, running, failed } = impact;
  const ran = Boolean(data) || failed;
  const label = running ? 'Analizando…' : ran ? 'Volver a analizar' : 'Analizar impacto';
  const showResult = !running && !failed && data;

  return (
    <div className={styles.layout}>
      <p role="status" className="visually-hidden" data-testid="impact-announcer">{announcementFor(impact, element.name)}</p>

      <section className={`${common.card} ${styles.card}`} aria-labelledby={elementTitleId}>
        <h2 id={elementTitleId} className={styles.cardTitle}>Elemento que presenta la falla</h2>
        <dl className={styles.facts}>
          <dt>Nombre</dt><dd className={styles.elementName}>{element.name}</dd>
          <dt>Tipo</dt><dd>{kindLabel(element.kind)}</dd>
          <dt>Estado</dt><dd><ElementStatusBadge status={element.status} /></dd>
          <dt>Identificador</dt><dd><code className={styles.uuid}>{element.id}</code></dd>
        </dl>
        {element.status === 'inactive' && (
          <p className={styles.note}>
            El elemento está inactivo: el análisis no se ejecutará (el backend responde con la advertencia <code>ELEMENT_INACTIVE</code>).
          </p>
        )}
        <div className={styles.actions}>
          {/*
            Mismo botón para analizar y volver a analizar. Durante la consulta se marca con
            aria-disabled (no `disabled`, que haría perder el foco) y los clics se ignoran.
          */}
          <button
            type="button"
            className={`${common.button} ${common.buttonPrimary} ${running ? styles.busy : ''}`}
            aria-disabled={running || undefined}
            onClick={() => {
              if (!running) impact.run();
            }}
          >
            <Icon name="impact" size={16} />
            {label}
          </button>
          <Link to={`/elements/${element.id}`} className={common.button}>Abrir detalle</Link>
          {showResult && data.analyzed && (
            <Link to={mapWithImpact(element.id)} className={common.button}>
              <Icon name="relationships" size={16} />
              Visualizar en el mapa
            </Link>
          )}
        </div>
      </section>

      <section className={`${common.card} ${styles.card}`} aria-labelledby={resultTitleId} aria-busy={running}>
        <h2 id={resultTitleId} className={styles.cardTitle}>Resultado del análisis</h2>
        {!ran && !running && (
          <EmptyState
            title="Todavía no se ha ejecutado el análisis"
            description={`Pulsa «Analizar impacto» para consultar qué elementos dependen de «${element.name}». El resultado corresponde al momento de la consulta.`}
          />
        )}
        {running && <p className={styles.running}>Analizando el impacto de «{element.name}»…</p>}
        {!running && failed && (
          <ErrorState
            title={impact.error?.status === 404 ? 'Elemento no encontrado' : 'No se pudo completar el análisis'}
            error={impact.error}
          />
        )}
        {showResult && <ResultBody result={data} element={element} ranAt={impact.ranAt} />}
      </section>
    </div>
  );
}

function ResultBody({ result, element, ranAt }) {
  if (!result.analyzed) {
    return (
      <div className={styles.result}>
        <RanAt ranAt={ranAt} />
        <ImpactWarnings result={result} />
        <p className={styles.note}>
          Sin análisis no hay afectados que mostrar: esto no significa que ningún elemento dependa de «{element.name}».
        </p>
        <div className={styles.actions}>
          <Link to={`/elements/${element.id}`} className={common.button}>Abrir la ficha del elemento</Link>
        </div>
      </div>
    );
  }
  const summary = summarizeImpact(result);
  const { direct, indirect } = splitByType(result.affected);
  return (
    <div className={styles.result}>
      <RanAt ranAt={ranAt} />
      <ImpactWarnings result={result} />
      <ImpactSummary result={result} name={element.name} />
      {summary.total === 0 ? (
        <EmptyState
          title={`Ningún elemento depende de «${element.name}»`}
          description="El análisis se ejecutó y no encontró dependientes activos (DEPENDS_ON). Las conexiones (CONNECTED_TO) no intervienen en el impacto."
        />
      ) : (
        <>
          <p className={styles.note}>
            Impacto potencial según las dependencias registradas: no afirma que estos elementos estén fallando. El análisis solo
            recorre elementos activos. La profundidad es el número mínimo de dependencias hasta «{element.name}».
          </p>
          <AffectedList
            title="Impactos directos"
            items={direct}
            empty="Ningún elemento depende directamente."
            headingLevel={3}
          />
          <AffectedList
            title="Impactos indirectos"
            items={indirect}
            empty="Ningún elemento depende indirectamente."
            headingLevel={3}
          />
        </>
      )}
    </div>
  );
}
