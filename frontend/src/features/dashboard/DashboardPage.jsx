import { Link } from 'react-router';

import { MODULES } from '../../app/modules.js';
import { Icon } from '../../components/common/Icon.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import { Badge } from '../../components/common/StatusBadge.jsx';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { INCIDENT_SEVERITIES } from '../../services/api/contracts.js';
import { useCan } from '../auth/permissions.js';
import {
  formatDateTime,
  formatNumber,
  incidentStatusLabel,
  INCIDENT_STATUS_TONES,
  kindLabel,
  severityLabel,
} from '../../utils/format.js';
import { useDashboardSummary } from './useDashboardSummary.js';
import { HEALTH_REFETCH_MS, useBackendHealth, useNeo4jHealth } from './useHealth.js';
import styles from './dashboard.module.css';

/**
 * Panel operativo. Métricas de GET /api/dashboard/summary (una sola petición,
 * sin sondeo; ver useDashboardSummary) y estado de /api/health y
 * /api/health/neo4j (las mismas consultas que la barra superior).
 *
 * Disponibilidad parcial: el resumen y las comprobaciones de salud son
 * consultas independientes; si una falla, el resto se sigue mostrando. Si
 * falla una actualización con datos ya cargados, se conservan con un aviso.
 *
 * Los enlaces solo usan filtros que los listados aceptan de verdad: no hay
 * filtro «activos» ni «sin técnico» en /incidents, así que esas tarjetas no
 * son enlaces.
 */
export function DashboardPage() {
  const summary = useDashboardSummary();
  const backend = useBackendHealth();
  const neo4j = useNeo4jHealth();
  const refreshing = summary.isFetching || backend.isFetching || neo4j.isFetching;

  const can = useCan();
  const refresh = () => {
    summary.refetch();
    backend.refetch();
    if (neo4j.allowed) neo4j.refetch();
  };

  const generatedAt = summary.data ? formatDateTime(summary.data.generatedAt) : null;

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Estado operativo de la infraestructura, los incidentes y los técnicos."
        actions={(
          <div className={styles.headerActions}>
            <span className={styles.generatedAt} aria-live="polite">
              {summary.isFetching ? 'Actualizando…' : generatedAt ? `Datos de ${generatedAt}` : null}
            </span>
            <button type="button" className={common.button} onClick={refresh} disabled={refreshing}>
              <Icon name="refresh" size={16} />
              Actualizar
            </button>
          </div>
        )}
      />

      <SummarySections summary={summary} />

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
              ['Comprobado', formatDateTime(data.timestamp) ?? '—'],
            ],
          })}
        />
        {neo4j.allowed && (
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
        )}
      </div>

      <h2 className={styles.sectionTitle}>Accesos rápidos</h2>
      <nav aria-label="Accesos rápidos" className={styles.moduleGrid}>
        {MODULES.filter((m) => m.key !== 'dashboard' && can(m.permission)).map((m) => <ModuleCard key={m.key} module={m} />)}
      </nav>
    </>
  );
}

/* ---------- Métricas */

function SummarySections({ summary }) {
  const can = useCan();
  if (summary.isPending) return <SummarySkeleton />;
  if (!summary.data) {
    return (
      <div className={styles.block}>
        <ErrorState
          title="No se pudo cargar el resumen operativo"
          error={summary.error}
          onRetry={() => summary.refetch()}
          retrying={summary.isFetching}
        />
      </div>
    );
  }

  const { elements, incidents, technicians } = summary.data;
  const empty = elements.total === 0 && incidents.total === 0 && technicians.total === 0;

  return (
    <>
      {summary.isError && (
        <div className={styles.block}>
          <Notice tone="warning" title="No se pudo actualizar el resumen">
            Se muestran los datos anteriores. {summary.error?.message}
          </Notice>
        </div>
      )}

      {empty ? (
        <div className={styles.block}>
          <EmptyState
            title="Todavía no hay datos"
            description="Registra los elementos de la infraestructura, los técnicos y los incidentes para ver aquí su estado."
            action={(can('elements:write') || can('technicians:write')) && (
              <>
                {can('elements:write') && <Link to="/elements/new" className={`${common.button} ${common.buttonPrimary}`}><Icon name="plus" size={16} />Nuevo elemento</Link>}
                {can('technicians:write') && <Link to="/technicians/new" className={common.button}><Icon name="plus" size={16} />Nuevo técnico</Link>}
              </>
            )}
          />
        </div>
      ) : (
        <>
          <section aria-labelledby="dash-infra" className={styles.block}>
            <h2 id="dash-infra" className={styles.sectionTitle}>Infraestructura</h2>
            <div className={styles.metricGrid}>
              <Metric label="Elementos" value={elements.total} to="/elements" />
              <Metric label="Elementos activos" value={elements.active} to="/elements?status=active" />
              <Metric label="Elementos inactivos" value={elements.inactive} to="/elements?status=inactive" />
              <Metric label="Técnicos" value={technicians.total} to="/technicians" />
              <Metric label="Técnicos activos" value={technicians.active} to="/technicians?active=true" />
              <Metric label="Técnicos inactivos" value={technicians.inactive} to="/technicians?active=false" />
            </div>
            <KindList byKind={elements.byKind} />
          </section>

          <section aria-labelledby="dash-incidents" className={styles.block}>
            <h2 id="dash-incidents" className={styles.sectionTitle}>Incidentes</h2>
            <div className={styles.metricGrid}>
              <Metric label="Abiertos" value={incidents.byStatus.open} to="/incidents?status=open" />
              <Metric label="En curso" value={incidents.byStatus.in_progress} to="/incidents?status=in_progress" />
              <Metric label="Activos" value={incidents.active} hint="Abiertos y en curso" />
              <Metric
                label="Activos sin técnico"
                value={incidents.unassignedActive}
                hint="Sin técnico asignado"
                tone={incidents.unassignedActive > 0 ? 'warning' : undefined}
              />
            </div>
            <div className={styles.twoColumns}>
              <SeverityDistribution bySeverity={incidents.bySeverity} total={incidents.total} />
              <Workload workload={technicians.workload} withActiveIncidents={technicians.withActiveIncidents} />
            </div>
          </section>

          <section aria-labelledby="dash-recent" className={styles.block}>
            <h2 id="dash-recent" className={styles.sectionTitle}>Incidentes recientes</h2>
            <RecentIncidents recent={incidents.recent} />
          </section>
        </>
      )}
    </>
  );
}

function SummarySkeleton() {
  return (
    <div className={styles.block} role="status" aria-label="Cargando el resumen operativo">
      <div className={styles.metricGrid}>
        {Array.from({ length: 6 }, (_, n) => (
          <div key={n} className={`${common.card} ${styles.metric}`}>
            <Skeleton width="55%" />
            <Skeleton width="30%" height={24} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Tarjeta de una cifra; enlace al listado filtrado si existe ese filtro. */
function Metric({ label, value, to, hint, tone }) {
  const content = (
    <>
      <span className={styles.metricLabel}>{label}</span>
      <span className={`${styles.metricValue} ${tone === 'warning' ? styles.metricWarning : ''}`}>{formatNumber(value)}</span>
      {hint && <span className={styles.metricHint}>{hint}</span>}
    </>
  );
  return to
    ? <Link to={to} className={`${common.card} ${styles.metric} ${styles.metricLink}`}>{content}</Link>
    : <div className={`${common.card} ${styles.metric}`}>{content}</div>;
}

/** Tipos con al menos un elemento, con enlace al listado filtrado por tipo. */
function KindList({ byKind }) {
  const present = byKind.filter((k) => k.total > 0);
  if (present.length === 0) return null;
  return (
    <ul className={styles.kindList} aria-label="Elementos por tipo">
      {present.map((k) => (
        <li key={k.kind}>
          <Link to={`/elements?kind=${k.kind}`} className={styles.kindChip}>
            {kindLabel(k.kind)} <strong>{formatNumber(k.total)}</strong>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * Distribución por gravedad con barras CSS (sin biblioteca de gráficos). Las
 * barras son decorativas (aria-hidden): la cifra y el porcentaje van en texto.
 */
function SeverityDistribution({ bySeverity, total }) {
  const percent = (n) => (total > 0 ? Math.round((n / total) * 100) : 0);
  return (
    <div className={`${common.card} ${styles.panel}`}>
      <h3 className={styles.panelTitle}>Incidentes por gravedad</h3>
      <ul className={styles.barList}>
        {[...INCIDENT_SEVERITIES].reverse().map((s) => (
          <li key={s} className={styles.barRow}>
            <Link to={`/incidents?severity=${s}`} className={styles.barLabel}>{severityLabel(s)}</Link>
            <span className={styles.barTrack} aria-hidden="true">
              <span className={`${styles.barFill} ${styles[`sev_${s}`]}`} style={{ width: `${percent(bySeverity[s])}%` }} />
            </span>
            <span className={styles.barValue}>
              {formatNumber(bySeverity[s])}
              <span className={styles.barPercent}> ({percent(bySeverity[s])} %)</span>
            </span>
          </li>
        ))}
      </ul>
      <p className={styles.panelNote}>Total: {formatNumber(total)} incidentes, en cualquier estado.</p>
    </div>
  );
}

function Workload({ workload, withActiveIncidents }) {
  return (
    <div className={`${common.card} ${styles.panel}`}>
      <h3 className={styles.panelTitle}>Carga de técnicos</h3>
      {workload.length === 0 ? (
        <p className={styles.panelEmpty}>Ningún técnico tiene incidentes activos asignados.</p>
      ) : (
        <>
          <ol className={styles.rankList}>
            {workload.map((t) => (
              <li key={t.id} className={styles.rankRow}>
                <Link to={`/technicians/${t.id}`}>{t.name}</Link>
                {!t.active && <Badge tone="neutral">Inactivo</Badge>}
                <span className={styles.rankValue}>
                  {formatNumber(t.activeIncidents)} {t.activeIncidents === 1 ? 'incidente activo' : 'incidentes activos'}
                </span>
              </li>
            ))}
          </ol>
          <p className={styles.panelNote}>
            {formatNumber(withActiveIncidents)} {withActiveIncidents === 1 ? 'técnico tiene' : 'técnicos tienen'} incidentes activos.
            {withActiveIncidents > workload.length && ` Se muestran los ${workload.length} con más carga.`}
          </p>
        </>
      )}
    </div>
  );
}

function RecentIncidents({ recent }) {
  const can = useCan();
  if (recent.length === 0) {
    return (
      <div className={`${common.card} ${styles.panel}`}>
        <p className={styles.panelEmpty}>No hay incidentes registrados.</p>
        {can('incidents:write') && <Link to="/incidents/new" className={common.button}><Icon name="plus" size={16} />Nuevo incidente</Link>}
      </div>
    );
  }
  return (
    <div className={`${common.card} ${styles.tableWrap}`}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Incidente</th>
            <th scope="col">Estado</th>
            <th scope="col">Gravedad</th>
            <th scope="col">Elemento</th>
            <th scope="col">Técnico</th>
            <th scope="col">Reportado</th>
          </tr>
        </thead>
        <tbody>
          {recent.map((i) => (
            <tr key={i.id}>
              <td><Link to={`/incidents/${i.id}`}>{i.title}</Link></td>
              <td><Badge tone={INCIDENT_STATUS_TONES[i.status] ?? 'neutral'}>{incidentStatusLabel(i.status)}</Badge></td>
              <td>{severityLabel(i.severity)}</td>
              <td>{i.element ? <Link to={`/elements/${i.element.id}`}>{i.element.name}</Link> : '—'}</td>
              <td>{i.technician ? <Link to={`/technicians/${i.technician.id}`}>{i.technician.name}</Link> : <span className={styles.muted}>Sin asignar</span>}</td>
              <td>{formatDateTime(i.reportedAt) ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- Estado del sistema y accesos */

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
