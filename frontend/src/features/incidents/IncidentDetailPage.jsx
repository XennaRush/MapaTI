import { useIsMutating } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';

import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import { ElementStatusBadge } from '../../components/common/StatusBadge.jsx';
import { ErrorState, Skeleton } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { formatDateTime, kindLabel } from '../../utils/format.js';
import { isUuid } from '../../utils/uuid.js';
import { useCan } from '../auth/permissions.js';
import layout from '../elements/elements.module.css';
import { IncidentStatusBadge, LifecycleSteps, SeverityBadge } from './IncidentBadges.jsx';
import { IncidentForm } from './IncidentForm.jsx';
import {
  buildUpdatePayload,
  canDelete,
  canEdit,
  failureResult,
  incidentStatusLabel,
  nextTransition,
  valuesFromIncident,
} from './incidentModel.js';
import { IncidentTechnician } from './IncidentTechnician.jsx';
import { useDeleteIncident, useIncident, useIncidentTransition, useUpdateIncident } from './useIncidents.js';
import styles from './incidents.module.css';

/**
 * Detalle y administración de un incidente (GET /api/incidents/:id):
 * resumen, elemento afectado (con acceso a su ficha, al análisis de impacto y
 * al mapa), descripción, técnico, fechas, edición (PATCH), ciclo de vida
 * (start / resolve / close) y eliminación (solo open).
 *
 * Cada acción se ofrece solo en los estados en que el backend la admite. Una
 * operación a la vez. Tras un 404/409 o una escritura sin respuesta, el
 * incidente se vuelve a consultar y el resultado se presenta como tal (nunca
 * como éxito sin confirmación). Los avisos viven a nivel de página para
 * sobrevivir a que el incidente deje de existir.
 */
export function IncidentDetailPage() {
  const { id } = useParams();
  const location = useLocation();
  const fromSearch = typeof location.state?.fromSearch === 'string' ? location.state.fromSearch : '';
  const validId = isUuid(id) ? id.toLowerCase() : null;
  const [result, setResult] = useState(null);

  return (
    <>
      <Link to={`/incidents${fromSearch}`} className={layout.backLink}>
        <Icon name="arrowLeft" size={16} />
        Volver a incidentes
      </Link>
      {result && (
        <div className={layout.pageNotice}>
          <Notice tone={result.tone} title={result.title} details={result.details ?? []} assertive={result.assertive} onDismiss={() => setResult(null)}>
            {result.message}
          </Notice>
        </div>
      )}
      {validId === null ? (
        <section className={common.card}>
          <ErrorState title="Identificador no válido" error={{ message: 'El enlace no contiene un identificador de incidente válido.' }} />
        </section>
      ) : (
        <IncidentLoader key={validId} id={validId} fromSearch={fromSearch} onResult={setResult} />
      )}
    </>
  );
}

function IncidentLoader({ id, fromSearch, onResult }) {
  const query = useIncident(id);
  if (query.isPending) {
    return (
      <section className={`${common.card} ${layout.detailCard}`} aria-busy="true" aria-label="Cargando incidente">
        <Skeleton width="45%" height={20} />
        <div style={{ display: 'grid', gap: 12, marginTop: 24 }}>
          {[60, 40, 70, 50].map((w) => <Skeleton key={w} width={`${w}%`} />)}
        </div>
      </section>
    );
  }
  if (query.isError) {
    return (
      <section className={common.card}>
        <ErrorState
          title={query.error.status === 404 ? 'Incidente no encontrado' : 'No se pudo cargar el incidente'}
          error={query.error.status === 404 ? { message: 'El incidente no existe o se ha eliminado.' } : query.error}
          onRetry={query.error.status === 404 || query.error.status === 400 ? undefined : () => query.refetch()}
          retrying={query.isFetching}
        />
        <div className={common.stateActions}>
          <Link to={`/incidents${fromSearch}`} className={common.button}>Ir al inventario de incidentes</Link>
        </div>
      </section>
    );
  }
  return <IncidentDetail incident={query.data} refreshing={query.isFetching} onRefresh={() => query.refetch()} fromSearch={fromSearch} onResult={onResult} />;
}

function IncidentDetail({ incident, refreshing, onRefresh, fromSearch, onResult }) {
  const navigate = useNavigate();
  const update = useUpdateIncident();
  const transition = useIncidentTransition();
  const remove = useDeleteIncident();
  const mutating = useIsMutating() > 0;
  // Edición sobre la versión de partida: los cambios se calculan respecto a lo que el usuario vio.
  const [editBase, setEditBase] = useState(null);
  const [confirming, setConfirming] = useState(null); // transición pendiente de confirmar
  const [confirmDelete, setConfirmDelete] = useState(false);
  const lock = useRef(false);
  const headingRef = useRef(null);
  const technicianHeadingRef = useRef(null);
  const editing = editBase !== null;
  const busy = mutating || editing;
  // RBAC V1: cada acción solo aparece con su permiso (la autoridad es el backend).
  const allowed = useCan();
  const mayEdit = canEdit(incident.status) && allowed('incidents:write');
  const mayDelete = canDelete(incident.status) && allowed('incidents:delete');
  const next = allowed('incidents:transition') ? nextTransition(incident.status) : null;

  const startEdit = () => {
    if (busy || !mayEdit) return;
    update.reset();
    onResult(null);
    setEditBase(incident);
  };

  const save = async (values) => {
    try {
      const updated = await update.mutateAsync({ id: incident.id, changes: buildUpdatePayload(editBase, values) });
      setEditBase(null);
      onResult({ tone: 'success', title: `Cambios guardados en «${updated.title}».` });
    } catch (error) {
      // 404 (eliminado) o 409 (ya no editable): el formulario ya no tiene sentido; el aviso explica por qué.
      if (!error?.ambiguous && (error?.status === 404 || error?.status === 409)) {
        setEditBase(null);
        onResult(failureResult(error, { failed: 'No se pudieron guardar los cambios.' }));
      }
      throw error;
    }
  };

  const runTransition = async () => {
    if (lock.current || !confirming) return;
    lock.current = true;
    const rule = confirming;
    try {
      await transition.mutateAsync({ id: incident.id, action: rule.action });
      onResult({ tone: 'success', title: rule.done });
    } catch (error) {
      onResult(failureResult(error, rule));
    } finally {
      lock.current = false;
      setConfirming(null);
    }
  };

  const runDelete = async () => {
    if (lock.current) return;
    lock.current = true;
    try {
      await remove.mutateAsync({ id: incident.id });
      navigate(`/incidents${fromSearch}`, {
        state: {
          notice: {
            tone: 'success',
            title: `El incidente «${incident.title}» se ha eliminado.`,
            details: [`El elemento afectado${incident.element ? ` «${incident.element.name}»` : ''}${incident.technician ? ` y el técnico «${incident.technician.name}»` : ''} se conservan.`],
          },
        },
      });
    } catch (error) {
      onResult(failureResult(error, {
        failed: `No se pudo eliminar «${incident.title}».`,
        unconfirmed: `No se pudo confirmar la eliminación de «${incident.title}».`,
      }));
      setConfirmDelete(false);
    } finally {
      lock.current = false;
    }
  };

  const rows = [
    ['Gravedad', <SeverityBadge key="severity" severity={incident.severity} />],
    ['Estado', <IncidentStatusBadge key="status" status={incident.status} />],
    ['Identificador', <code key="id">{incident.id}</code>],
  ];

  return (
    <div className={layout.detailGrid}>
      <div className={layout.detailMain}>
        <section className={`${common.card} ${layout.detailCard}`} aria-label={editing ? 'Editar incidente' : 'Resumen del incidente'}>
          <div className={layout.detailHeader}>
            <div className={styles.titleRow}>
              <h1 ref={headingRef} tabIndex={-1} className={layout.detailTitle}>{incident.title}</h1>
              <span className={styles.headerBadges}>
                <SeverityBadge severity={incident.severity} withLabel />
                <IncidentStatusBadge status={incident.status} withLabel />
              </span>
            </div>
            {!editing && (
              <div className={layout.detailActions} role="group" aria-label="Acciones del incidente">
                {next && (
                  <button type="button" className={`${common.button} ${common.buttonPrimary}`} onClick={() => !busy && setConfirming(next)} disabled={busy}>
                    {transition.isPending ? next.pendingLabel : next.label}
                  </button>
                )}
                {mayEdit && (
                  <button type="button" className={common.button} onClick={startEdit} disabled={busy}>Editar</button>
                )}
                {mayDelete && (
                  <button type="button" className={`${common.button}`} onClick={() => !busy && setConfirmDelete(true)} disabled={busy}>
                    {remove.isPending ? 'Eliminando…' : 'Eliminar'}
                  </button>
                )}
                <button type="button" className={`${common.button} ${common.buttonGhost}`} onClick={onRefresh} disabled={refreshing}>
                  <Icon name="refresh" size={16} />
                  {refreshing ? 'Actualizando…' : 'Actualizar'}
                </button>
              </div>
            )}
          </div>

          <div className={`${styles.section} ${styles.block}`}>
            <LifecycleSteps status={incident.status} />
            {incident.status === 'closed' && (
              <p className={styles.note}>Incidente cerrado: es el estado final y no admite más cambios.</p>
            )}
            {!editing && !canEdit(incident.status) && incident.status !== 'closed' && (
              <p className={styles.note}>
                Un incidente {incidentStatusLabel(incident.status).toLowerCase()} ya no se puede editar ni cambiar de técnico; solo cerrarse.
              </p>
            )}
          </div>

          {editing ? (
            <div className={layout.editArea}>
              <IncidentForm
                mode="edit"
                initialValues={valuesFromIncident(editBase)}
                onSubmit={save}
                onCancel={() => { update.reset(); setEditBase(null); }}
                pending={update.isPending}
                serverError={update.error}
                submitLabel="Guardar cambios"
                pendingLabel="Guardando…"
              />
            </div>
          ) : (
            <>
              <dl className={layout.properties}>
                {rows.map(([label, value]) => (
                  <div key={label} style={{ display: 'contents' }}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <div className={`${styles.section} ${styles.block}`}>
                <h2 className={styles.stepTitle}>Descripción</h2>
                {incident.description
                  ? <p className={styles.description}>{incident.description}</p>
                  : <p className={styles.note}>Sin descripción.</p>}
              </div>
            </>
          )}
        </section>

        <section className={`${common.card} ${layout.detailCard}`} aria-label="Técnico">
          <IncidentTechnician incident={incident} locked={busy} onResult={onResult} headingRef={technicianHeadingRef} />
        </section>
      </div>

      <div className={layout.detailMain}>
        <AffectedElement element={incident.element} />
        <section className={`${common.card} ${layout.detailCard}`} aria-labelledby="incident-dates">
          <h2 id="incident-dates" className={styles.stepTitle}>Fechas</h2>
          <ul className={styles.timeline}>
            <li><span><span className={styles.timelineLabel}>Reportado:</span> {formatDateTime(incident.reportedAt) ?? '—'}</span></li>
            {incident.resolvedAt && (
              <li><span><span className={styles.timelineLabel}>Resuelto:</span> {formatDateTime(incident.resolvedAt) ?? '—'}</span></li>
            )}
            <li><span><span className={styles.timelineLabel}>Última actualización:</span> {formatDateTime(incident.updatedAt) ?? '—'}</span></li>
          </ul>
          <p className={styles.note}>
            El backend registra la fecha de reporte, la de resolución y la de la última modificación. No guarda la fecha de cada cambio de estado.
          </p>
        </section>
      </div>

      <ConfirmDialog
        open={confirming !== null}
        title={confirming?.confirmTitle}
        tone="primary"
        confirmLabel={confirming?.label}
        pendingLabel={confirming?.pendingLabel}
        pending={transition.isPending}
        onCancel={() => !lock.current && setConfirming(null)}
        onConfirm={runTransition}
        fallbackFocusRef={headingRef}
      >
        <p>{confirming?.confirmText}</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmDelete}
        title="¿Eliminar el incidente?"
        confirmLabel="Eliminar incidente"
        pendingLabel="Eliminando…"
        pending={remove.isPending}
        onCancel={() => !lock.current && setConfirmDelete(false)}
        onConfirm={runDelete}
        fallbackFocusRef={headingRef}
      >
        <p>Se eliminará definitivamente el registro de <strong>«{incident.title}»</strong>. Solo los incidentes abiertos se pueden eliminar.</p>
        <ul className={styles.consequences}>
          <li>Se eliminan sus relaciones OCCURRED_ON (con el elemento) y ASSIGNED_TO (con el técnico, si lo tiene).</li>
          <li>El elemento afectado{incident.element ? ` «${incident.element.name}»` : ''} se conserva.</li>
          <li>{incident.technician ? `El técnico «${incident.technician.name}» se conserva.` : 'No tiene técnico asignado.'}</li>
        </ul>
      </ConfirmDialog>
    </div>
  );
}

/** Elemento afectado (OCCURRED_ON, inmutable) y accesos a su ficha, al análisis de impacto y al mapa. */
function AffectedElement({ element }) {
  return (
    <section className={`${common.card} ${layout.detailCard}`} aria-labelledby="incident-element">
      <div className={styles.section}>
        <h2 id="incident-element" className={styles.stepTitle}>Elemento afectado</h2>
        {element ? (
          <>
            <div className={styles.subject}>
              <span className={styles.subjectName}>{element.name}</span>
              <span className={styles.subjectMeta}>
                {kindLabel(element.kind)}
                <ElementStatusBadge status={element.status} />
              </span>
              <code className={styles.uuid}>{element.id}</code>
            </div>
            <div className={styles.actions}>
              <Link to={`/elements/${element.id}`} className={common.button} aria-label={`Ver elemento «${element.name}»`}>
                Ver elemento
              </Link>
              <Link to={`/impact?elementId=${element.id}`} className={common.button} aria-label={`Analizar impacto de «${element.name}»`}>
                <Icon name="impact" size={16} />
                Analizar impacto
              </Link>
              <Link to={`/relationships?rootId=${element.id}`} className={common.button} aria-label={`Visualizar «${element.name}» en el mapa`}>
                <Icon name="relationships" size={16} />
                Visualizar en el mapa
              </Link>
            </div>
            {element.status === 'inactive' && (
              <p className={styles.note}>El elemento está inactivo: el análisis de impacto no se ejecuta sobre elementos inactivos.</p>
            )}
            <p className={styles.note}>La asociación con el elemento (OCCURRED_ON) se fija al registrar el incidente y no se puede cambiar.</p>
          </>
        ) : (
          <p className={styles.note}>
            El backend no devolvió el elemento de este incidente (relación OCCURRED_ON ausente). Debe revisarse con las auditorías de integridad.
          </p>
        )}
      </div>
    </section>
  );
}
