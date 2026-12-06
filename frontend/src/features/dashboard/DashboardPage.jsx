import { Link } from 'react-router';

import { MODULES } from '../../app/modules.js';
import { Icon } from '../../components/common/Icon.jsx';
import { Badge } from '../../components/common/StatusBadge.jsx';
import { PageHeader, Skeleton } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { formatDateTime, formatDuration } from '../../utils/format.js';
import { HEALTH_REFETCH_MS, useBackendHealth, useNeo4jHealth } from './useHealth.js';
import styles from './dashboard.module.css';

/**
 * Panel inicial. Solo muestra información que el backend ofrece de verdad:
 * el estado de /api/health y /api/health/neo4j. No hay conteos de
 * infraestructura: el backend no expone métricas agregadas.
 */
export function DashboardPage() {
  const backend = useBackendHealth();
  const neo4j = useNeo4jHealth();

  return (
    <>
      <PageHeader
        title="Panel de MapaTI"
        description="Modelado de la infraestructura tecnológica como grafo y análisis del impacto de los incidentes."
      />

      <h2 className={styles.sectionTitle}>Estado del sistema</h2>
      <div className={styles.statusGrid}>
        <StatusCard
          title="API del backend"
          icon="server"
          query={backend}
          render={(data) => ({
            badge: <Badge tone="success">En línea</Badge>,
            facts: [
              ['Servicio', data.service],
              ['Tiempo en ejecución', formatDuration(data.uptimeSeconds) ?? '—'],
              ['Comprobado', formatDateTime(data.timestamp) ?? '—'],
            ],
          })}
        />
        <StatusCard
          title="Base de datos Neo4j"
          icon="database"
          query={neo4j}
          render={(data) => (data.connected
            ? {
              badge: <Badge tone="success">Conectada</Badge>,
              facts: [
                ['Servidor', data.server ?? '—'],
                ['Comprobado', formatDateTime(data.timestamp) ?? '—'],
              ],
            }
            : {
              badge: <Badge tone="danger">Sin conexión</Badge>,
              message: data.message,
            })}
        />
      </div>

      <h2 className={styles.sectionTitle}>Módulos</h2>
      <div className={styles.moduleGrid}>
        {MODULES.filter((m) => m.key !== 'dashboard').map((m) => <ModuleCard key={m.key} module={m} />)}
      </div>
    </>
  );
}

function StatusCard({ title, icon, query, render }) {
  let badge;
  let body;
  if (query.isPending) {
    badge = <Badge tone="neutral">Comprobando…</Badge>;
    body = <div style={{ display: 'grid', gap: 8 }}><Skeleton width="60%" /><Skeleton width="45%" /></div>;
  } else if (query.isError) {
    badge = <Badge tone="danger">{query.error.kind === 'config' ? 'Sin configurar' : 'Sin conexión'}</Badge>;
    body = <p className={styles.message}>{query.error.message}</p>;
  } else {
    const view = render(query.data);
    badge = view.badge;
    body = view.facts
      ? (
        <dl className={styles.facts}>
          {view.facts.map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      )
      : <p className={styles.message}>{view.message}</p>;
  }
  return (
    <section className={`${common.card} ${styles.statusCard}`} aria-label={title}>
      <div className={styles.statusHead}>
        <span className={styles.statusName}><span className={styles.statusIcon}><Icon name={icon} /></span>{title}</span>
        {badge}
      </div>
      {body}
      <div className={styles.statusHead}>
        <span className={styles.refreshNote}>Se actualiza cada {HEALTH_REFETCH_MS / 1000} s</span>
        <button type="button" className={`${common.button} ${common.buttonGhost}`} onClick={() => query.refetch()} disabled={query.isFetching}>
          <Icon name="refresh" size={14} />
          Comprobar
        </button>
      </div>
    </section>
  );
}

function ModuleCard({ module }) {
  const content = (
    <>
      <span className={styles.moduleHead}>
        <span className={styles.moduleName}><Icon name={module.icon} />{module.label}</span>
        {module.available ? <Badge tone="info">Disponible</Badge> : <Badge tone="neutral">En desarrollo</Badge>}
      </span>
      <span className={styles.moduleSummary}>{module.summary}</span>
    </>
  );
  return module.available
    ? <Link to={module.path} className={`${common.card} ${styles.moduleCard}`}>{content}</Link>
    : <div className={`${common.card} ${styles.moduleCard}`}>{content}</div>;
}
