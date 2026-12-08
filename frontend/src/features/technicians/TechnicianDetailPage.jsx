import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';

import { Icon } from '../../components/common/Icon.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import { ErrorState, Skeleton } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { isUuid } from '../../utils/uuid.js';
import { useCan } from '../auth/permissions.js';
import styles from '../elements/elements.module.css';
import { TechnicianForm } from './TechnicianForm.jsx';
import { buildUpdatePayload, failureResult, valuesFromTechnician } from './technicianModel.js';
import { TechnicianStatusBadge } from './TechnicianStatusBadge.jsx';
import { useTechnician, useUpdateTechnician } from './useTechnicians.js';
import { useTechnicianStatusAction } from './useTechnicianStatusAction.jsx';

/**
 * Detalle de un técnico (GET /api/technicians/:id) con edición (PATCH de
 * name, specialty y email) y ciclo de vida (deactivate / reactivate). No hay
 * eliminación (solo baja lógica). Technician no tiene fechas en el modelo v0.3.
 */
export function TechnicianDetailPage() {
  const { id } = useParams();
  const location = useLocation();
  const fromSearch = typeof location.state?.fromSearch === 'string' ? location.state.fromSearch : '';
  const valid = isUuid(id);

  return (
    <>
      <Link to={`/technicians${fromSearch}`} className={styles.backLink}>
        <Icon name="arrowLeft" size={16} />
        Volver a técnicos
      </Link>
      {valid ? (
        <TechnicianLoader id={id.toLowerCase()} startEditing={location.state?.edit === true} />
      ) : (
        <section className={common.card}>
          <ErrorState title="Identificador no válido" error={{ message: 'La dirección no contiene un identificador de técnico válido (UUID).' }} />
        </section>
      )}
    </>
  );
}

function TechnicianLoader({ id, startEditing }) {
  const query = useTechnician(id);
  if (query.isPending) {
    return (
      <section className={`${common.card} ${styles.detailCard}`} aria-busy="true" aria-label="Cargando técnico">
        <Skeleton width="40%" height={20} />
        <div style={{ display: 'grid', gap: 12, marginTop: 24 }}>
          {[60, 45, 70].map((w) => <Skeleton key={w} width={`${w}%`} />)}
        </div>
      </section>
    );
  }
  if (query.isError) {
    return (
      <section className={common.card}>
        <ErrorState
          title={query.error.status === 404 ? 'Técnico no encontrado' : 'No se pudo cargar el técnico'}
          error={query.error}
          onRetry={query.error.status === 404 || query.error.status === 400 ? undefined : () => query.refetch()}
          retrying={query.isFetching}
        />
      </section>
    );
  }
  return <TechnicianDetail key={query.data.id} technician={query.data} startEditing={startEditing} />;
}

function TechnicianDetail({ technician, startEditing }) {
  const can = useCan();
  const canEdit = can('technicians:write');
  const canLifecycle = can('technicians:lifecycle');
  // Al editar se fija la versión de partida: los cambios se calculan sobre lo que el usuario vio.
  // Sin technicians:write no se entra en edición aunque la navegación lo pida.
  const [editBase, setEditBase] = useState(startEditing && canEdit ? technician : null);
  const [notice, setNotice] = useState(null);
  const update = useUpdateTechnician();
  const status = useTechnicianStatusAction();
  const editing = editBase !== null;
  const statusPending = status.pendingId === technician.id;

  const startEdit = () => {
    update.reset();
    setNotice(null);
    status.clearResult();
    setEditBase(technician);
  };

  const save = async (values) => {
    const changes = buildUpdatePayload(editBase, values);
    try {
      await update.mutateAsync({ id: technician.id, changes });
    } catch (error) {
      // 404 (el técnico ya no existe): se cierra el formulario y se muestra el motivo.
      // 400, 409 (p. ej. email en uso) o sin respuesta: el formulario sigue abierto con
      // lo escrito y su aviso; sin respuesta, el técnico se vuelve a consultar por detrás
      // y nada se repite automáticamente (como en Elements).
      if (error?.status === 404) {
        setEditBase(null);
        setNotice(failureResult(error, { failed: 'No se pudieron guardar los cambios.', unconfirmed: '' }));
      }
      throw error;
    }
    setEditBase(null);
    setNotice({ tone: 'success', title: 'Cambios guardados.' });
  };

  const cancelEdit = () => {
    update.reset();
    setEditBase(null);
  };

  const rows = [
    ['Especialidad', technician.specialty],
    // Sin technicians:read-contact el backend no envía el email y la fila no se muestra.
    ...(can('technicians:read-contact') ? [['Email', technician.email]] : []),
    ['Estado', <TechnicianStatusBadge key="status" active={technician.active} />],
    ['Identificador', <code key="id">{technician.id}</code>],
  ];

  return (
    <div className={styles.detailGrid}>
      <div className={styles.detailMain}>
        {notice && !editing && (
          <Notice tone={notice.tone} title={notice.title} details={notice.details} assertive={notice.assertive} onDismiss={() => setNotice(null)}>
            {notice.message}
          </Notice>
        )}
        {status.result && !editing && (
          <Notice tone={status.result.tone} title={status.result.title} details={status.result.details} assertive={status.result.assertive} onDismiss={status.clearResult}>
            {status.result.message}
          </Notice>
        )}

        <section className={`${common.card} ${styles.detailCard}`} aria-label={editing ? 'Editar técnico' : 'Datos del técnico'}>
          <div className={styles.detailHeader}>
            <h1 className={styles.detailTitle}>
              {technician.name}
              <TechnicianStatusBadge active={technician.active} />
            </h1>
            {!editing && (
              <div className={styles.detailActions} role="group" aria-label="Acciones del técnico">
                {canEdit && (
                  <button type="button" className={common.button} onClick={startEdit} disabled={statusPending}>
                    Editar
                  </button>
                )}
                {canLifecycle && (
                  <button
                    type="button"
                    className={`${common.button} ${technician.active ? '' : common.buttonPrimary}`}
                    onClick={() => status.start(technician)}
                    disabled={statusPending}
                  >
                    {technician.active
                      ? (statusPending ? 'Desactivando…' : 'Desactivar')
                      : (statusPending ? 'Reactivando…' : 'Reactivar')}
                  </button>
                )}
              </div>
            )}
          </div>

          {editing ? (
            <div className={styles.editArea}>
              {!editBase.active && (
                <p className={styles.editNote}>El técnico está inactivo. Editarlo no cambia su estado.</p>
              )}
              <TechnicianForm
                mode="edit"
                initialValues={valuesFromTechnician(editBase)}
                onSubmit={save}
                onCancel={cancelEdit}
                pending={update.isPending}
                serverError={update.error}
                submitLabel="Guardar cambios"
                pendingLabel="Guardando…"
              />
            </div>
          ) : (
            <>
              <dl className={styles.properties}>
                {rows.map(([label, value]) => (
                  <div key={label} style={{ display: 'contents' }}>
                    <dt>{label}</dt>
                    <dd>{value ?? <span className={styles.muted}>—</span>}</dd>
                  </div>
                ))}
              </dl>
              <p className={styles.editNote}>
                El modelo de datos no registra fechas de alta ni de modificación de los técnicos.
              </p>
            </>
          )}
        </section>
      </div>

      <aside className={`${common.card} ${styles.detailCard}`} aria-label="Asignaciones del técnico">
        <h2 className={styles.sectionTitle}>Asignaciones</h2>
        <ul className={styles.upcoming}>
          <li>
            <Icon name="incidents" />
            <span>
              <strong>{technician.active ? 'Admite asignaciones nuevas' : 'No admite asignaciones nuevas'}</strong>
              {technician.active
                ? 'Se le pueden asignar incidentes abiertos o en curso desde el detalle de cada incidente.'
                : 'Conserva las asignaciones que ya tenía; reactívalo para volver a asignarle incidentes.'}
            </span>
          </li>
          <li>
            <Icon name="incidents" />
            <span>
              <strong><Link to="/incidents">Ir a los incidentes</Link></strong>
              Cada incidente muestra su técnico asignado. Editar, desactivar o reactivar un técnico nunca elimina sus asignaciones.
            </span>
          </li>
        </ul>
      </aside>
      {status.dialog}
    </div>
  );
}
