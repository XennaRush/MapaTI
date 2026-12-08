import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';

import { Icon } from '../../components/common/Icon.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import { ElementStatusBadge } from '../../components/common/StatusBadge.jsx';
import { ErrorState, Skeleton } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { formatDateTime, kindLabel } from '../../utils/format.js';
import { useCan } from '../auth/permissions.js';
import { ElementRelationships } from '../relationships/ElementRelationships.jsx';
import { ElementForm } from './ElementForm.jsx';
import { buildUpdatePayload, formValuesFromElement } from './elementForm.js';
import { useElement, useUpdateElement } from './useElements.js';
import { useElementStatusAction } from './useElementStatusAction.jsx';
import styles from './elements.module.css';

/**
 * Detalle de un elemento (GET /api/elements/:id) con edición (PATCH) y ciclo
 * de vida (deactivate / reactivate) y el área «Relaciones» (dependencias y
 * conexiones). Enlaza con el mapa (/relationships), con el análisis de
 * impacto (/impact) y con los incidentes del elemento (/incidents).
 */
export function ElementDetailPage() {
  const { id } = useParams();
  const location = useLocation();
  const query = useElement(id);
  const fromSearch = typeof location.state?.fromSearch === 'string' ? location.state.fromSearch : '';

  return (
    <>
      <Link to={`/elements${fromSearch}`} className={styles.backLink}>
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
      {query.isSuccess && (
        // La clave reinicia el modo edición y los avisos al cambiar de elemento.
        <ElementDetail key={query.data.id} element={query.data} startEditing={location.state?.edit === true} fromSearch={fromSearch} />
      )}
    </>
  );
}

function ElementDetail({ element, startEditing, fromSearch }) {
  const can = useCan();
  const canEdit = can('elements:write');
  const canLifecycle = can('elements:lifecycle');
  // Al editar se fija la versión de partida: los cambios se calculan sobre lo que el usuario vio.
  // Sin elements:write no se entra en edición aunque la navegación lo pida.
  const [editBase, setEditBase] = useState(startEditing && canEdit ? element : null);
  const [notice, setNotice] = useState(null);
  const update = useUpdateElement();
  const status = useElementStatusAction();
  const editing = editBase !== null;

  const startEdit = () => {
    update.reset();
    setNotice(null);
    status.clearResult();
    setEditBase(element);
  };

  const save = async (values) => {
    const changes = buildUpdatePayload(editBase, values);
    await update.mutateAsync({ id: element.id, changes });
    setEditBase(null);
    setNotice({ tone: 'success', title: 'Cambios guardados.' });
  };

  const cancelEdit = () => {
    update.reset();
    setEditBase(null);
  };

  const rows = [
    ['Tipo', kindLabel(element.kind)],
    ['Estado', <ElementStatusBadge key="status" status={element.status} />],
    ['Descripción', element.description],
    ['Ubicación', element.location],
    ['Identificador', <code key="id">{element.id}</code>],
    ['Fecha de alta', formatDateTime(element.createdAt)],
    ['Última modificación', formatDateTime(element.updatedAt)],
  ];
  const statusPending = status.pendingId === element.id;

  return (
    <div className={styles.detailGrid}>
      <div className={styles.detailMain}>
        {notice && !editing && <Notice tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)} />}
        {status.result && !editing && (
          <Notice tone={status.result.tone} title={status.result.title} details={status.result.details} assertive={status.result.assertive} onDismiss={status.clearResult}>
            {status.result.message}
          </Notice>
        )}

        <section className={`${common.card} ${styles.detailCard}`} aria-label={editing ? 'Editar elemento' : 'Propiedades del elemento'}>
          <div className={styles.detailHeader}>
            <h1 className={styles.detailTitle}>
              {element.name}
              <ElementStatusBadge status={element.status} />
            </h1>
            {!editing && (
              <div className={styles.detailActions} role="group" aria-label="Acciones del elemento">
                {canEdit && (
                  <button type="button" className={common.button} onClick={startEdit} disabled={statusPending}>
                    Editar
                  </button>
                )}
                {canLifecycle && (
                  <button
                    type="button"
                    className={`${common.button} ${element.status === 'active' ? '' : common.buttonPrimary}`}
                    onClick={() => status.start(element)}
                    disabled={statusPending}
                  >
                    {element.status === 'active'
                      ? (statusPending ? 'Desactivando…' : 'Desactivar')
                      : (statusPending ? 'Reactivando…' : 'Reactivar')}
                  </button>
                )}
                <Link to={`/relationships?rootId=${element.id}`} className={common.button}>
                  <Icon name="relationships" size={16} />
                  Explorar en mapa
                </Link>
                <Link to={`/impact?elementId=${element.id}`} className={common.button}>
                  <Icon name="impact" size={16} />
                  Analizar impacto
                </Link>
                {can('incidents:write') && (
                  <Link to={`/incidents/new?elementId=${element.id}`} className={common.button}>
                    <Icon name="incidents" size={16} />
                    Registrar incidente
                  </Link>
                )}
              </div>
            )}
          </div>

          {editing ? (
            <div className={styles.editArea}>
              {editBase.status === 'inactive' && (
                <p className={styles.editNote}>El elemento está inactivo. Editarlo no cambia su estado.</p>
              )}
              <ElementForm
                mode="edit"
                initialValues={formValuesFromElement(editBase)}
                onSubmit={save}
                onCancel={cancelEdit}
                pending={update.isPending}
                serverError={update.error}
                submitLabel="Guardar cambios"
                pendingLabel="Guardando…"
              />
            </div>
          ) : (
            <dl className={styles.properties}>
              {rows.map(([label, value]) => (
                <div key={label} style={{ display: 'contents' }}>
                  <dt>{label}</dt>
                  <dd>{value ?? <span className={styles.muted}>—</span>}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <ElementRelationships element={element} locked={editing} fromSearch={fromSearch} />
      </div>

      <aside className={`${common.card} ${styles.detailCard}`} aria-label="Incidentes del elemento">
        <h2 className={styles.sectionTitle}>Incidentes</h2>
        <ul className={styles.upcoming}>
          <li>
            <Icon name="incidents" />
            <span>
              <strong><Link to={`/incidents?elementId=${element.id}`}>Ver los incidentes de este elemento</Link></strong>
              Incidentes registrados sobre «{element.name}» (relación OCCURRED_ON), con su gravedad, estado y técnico.
            </span>
          </li>
        </ul>
      </aside>
      {status.dialog}
    </div>
  );
}
