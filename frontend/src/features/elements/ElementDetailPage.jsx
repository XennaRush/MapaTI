import { Link, useLocation, useParams } from 'react-router';

import { Icon } from '../../components/common/Icon.jsx';
import { ElementStatusBadge } from '../../components/common/StatusBadge.jsx';
import { ErrorState, Skeleton } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { formatDateTime, kindLabel } from '../../utils/format.js';
import { useElement } from './useElements.js';
import styles from './elements.module.css';

/**
 * Detalle de solo lectura de un elemento (GET /api/elements/:id). Las
 * relaciones, incidentes e impacto se incorporarán con sus módulos.
 */
export function ElementDetailPage() {
  const { id } = useParams();
  const location = useLocation();
  const query = useElement(id);
  const backTo = `/elements${typeof location.state?.fromSearch === 'string' ? location.state.fromSearch : ''}`;

  return (
    <>
      <Link to={backTo} className={styles.backLink}>
        <Icon name="arrowLeft" size={16} />
        Volver a elementos
      </Link>
      {query.isPending && (
        <section className={`${common.card} ${styles.detailCard}`} aria-busy="true" aria-label="Cargando elemento">
          <Skeleton width="40%" height={20} />
          <div style={{ display: 'grid', gap: 12, marginTop: 24 }}>
            {[60, 45, 70, 50].map((w) => <Skeleton key={w} width={`${w}%`} />)}
          </div>
        </section>
      )}
      {query.isError && (
        <section className={common.card}>
          <ErrorState
            title={query.error.status === 404 ? 'Elemento no encontrado' : 'No se pudo cargar el elemento'}
            error={query.error}
            onRetry={query.error.status === 404 || query.error.status === 400 ? undefined : () => query.refetch()}
            retrying={query.isFetching}
          />
        </section>
      )}
      {query.isSuccess && <ElementDetail element={query.data} />}
    </>
  );
}

function ElementDetail({ element }) {
  const rows = [
    ['Tipo', kindLabel(element.kind)],
    ['Descripción', element.description],
    ['Ubicación', element.location],
    ['Identificador', <code key="id">{element.id}</code>],
    ['Fecha de alta', formatDateTime(element.createdAt)],
    ['Última modificación', formatDateTime(element.updatedAt)],
  ];
  return (
    <div className={styles.detailGrid}>
      <section className={`${common.card} ${styles.detailCard}`} aria-label="Propiedades del elemento">
        <h1 className={styles.detailTitle}>
          {element.name}
          <ElementStatusBadge status={element.status} />
        </h1>
        <dl className={styles.properties}>
          {rows.map(([label, value]) => (
            <div key={label} style={{ display: 'contents' }}>
              <dt>{label}</dt>
              <dd>{value ?? <span className={styles.muted}>—</span>}</dd>
            </div>
          ))}
        </dl>
      </section>
      <aside className={`${common.card} ${styles.detailCard}`} aria-label="Próximas secciones">
        <h2 className={styles.sectionTitle}>Próximamente en esta vista</h2>
        <ul className={styles.upcoming}>
          <li><Icon name="relationships" /><span><strong>Relaciones</strong>Dependencias y conexiones del elemento.</span></li>
          <li><Icon name="impact" /><span><strong>Análisis de impacto</strong>Elementos afectados si este elemento falla.</span></li>
          <li><Icon name="incidents" /><span><strong>Incidentes</strong>Incidentes registrados sobre el elemento.</span></li>
        </ul>
      </aside>
    </div>
  );
}
