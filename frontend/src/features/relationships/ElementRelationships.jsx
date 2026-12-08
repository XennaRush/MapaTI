import { useId, useRef } from 'react';
import { Link } from 'react-router';

import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { Dialog } from '../../components/common/Dialog.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import { ElementStatusBadge } from '../../components/common/StatusBadge.jsx';
import { Skeleton } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { kindLabel } from '../../utils/format.js';
import { useCan } from '../auth/permissions.js';
import { ElementPicker } from './ElementPicker.jsx';
import { CONNECTION, DEPENDENCY, REFRESHED_DETAIL } from './relationshipTypes.jsx';
import { useConnections, useDependencies } from './useRelationships.js';
import { useRelationshipManager } from './useRelationshipManager.js';
import styles from './relationships.module.css';

/**
 * Área «Relaciones» del detalle de un elemento: dependencias (DEPENDS_ON) y
 * conexiones (CONNECTED_TO), con alta y baja mediante los endpoints del
 * backend. Siempre trabaja sobre el estado persistido del elemento: mientras
 * se edita (`locked`) no se permite ninguna operación.
 *
 * RBAC V1: sin `relationships:write` las relaciones se muestran en modo de
 * solo lectura (sin botones de alta ni de baja).
 */
export function ElementRelationships({ element, locked, fromSearch }) {
  const titleId = useId();
  const canManage = useCan()('relationships:write');
  const canCreate = canManage && !locked && element.status === 'active';
  return (
    <section className={`${common.card} ${styles.area}`} aria-labelledby={titleId}>
      <h2 id={titleId} className={styles.areaTitle}>
        <Icon name="relationships" />
        Relaciones
      </h2>
      {canManage && locked && (
        <p className={styles.areaNote} role="note">Guarda o cancela los cambios del elemento para gestionar sus relaciones.</p>
      )}
      {canManage && !locked && element.status !== 'active' && (
        <p className={styles.areaNote} role="note">
          El elemento está inactivo: no admite relaciones nuevas, pero sus relaciones se conservan y puedes eliminarlas.
        </p>
      )}
      <DependenciesSection element={element} locked={locked} canManage={canManage} canCreate={canCreate} fromSearch={fromSearch} />
      <ConnectionsSection element={element} locked={locked} canManage={canManage} canCreate={canCreate} fromSearch={fromSearch} />
    </section>
  );
}

function DependenciesSection({ element, locked, canManage, canCreate, fromSearch }) {
  const query = useDependencies(element.id);
  const dependentsId = useId();
  return (
    <RelationshipSection
      config={DEPENDENCY}
      element={element}
      query={query}
      items={query.data?.dependsOn}
      locked={locked}
      canManage={canManage}
      canCreate={canCreate}
      fromSearch={fromSearch}
      title="Este elemento depende de"
      description={<>Elementos que <strong>{element.name}</strong> necesita para funcionar. Si uno falla, {element.name} puede verse afectado.</>}
      emptyText="No depende de ningún elemento."
      loadErrorTitle="No se pudieron cargar las dependencias."
    >
      {query.isSuccess && (
        <div className={styles.dependents} aria-labelledby={dependentsId} role="group">
          <h4 id={dependentsId} className={styles.subTitle}>Elementos que dependen de este</h4>
          <p className={styles.sectionHint}>Se ven afectados si {element.name} falla. Esas dependencias se gestionan desde el detalle de cada elemento dependiente.</p>
          {query.data.dependents.length === 0 ? (
            <p className={styles.empty}>Ningún elemento depende de este.</p>
          ) : (
            <ul className={styles.list}>
              {query.data.dependents.map((n) => (
                <li key={n.id} className={styles.row}>
                  <NeighborSummary neighbor={n} fromSearch={fromSearch} icon="arrowRight" iconTitle="depende de este elemento" reversed />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </RelationshipSection>
  );
}

function ConnectionsSection({ element, locked, canManage, canCreate, fromSearch }) {
  const query = useConnections(element.id);
  return (
    <RelationshipSection
      config={CONNECTION}
      element={element}
      query={query}
      items={query.data?.connections}
      locked={locked}
      canManage={canManage}
      canCreate={canCreate}
      fromSearch={fromSearch}
      title="Elementos conectados"
      description={<>Conectividad física o lógica sin dirección: no implica dependencia ni interviene en el análisis de impacto.</>}
      emptyText="No tiene conexiones."
      loadErrorTitle="No se pudieron cargar las conexiones."
    />
  );
}

function RelationshipSection({ config, element, query, items, locked, canManage, canCreate, fromSearch, title, description, emptyText, loadErrorTitle, children }) {
  const headingId = useId();
  const headingRef = useRef(null);
  const sectionRef = useRef(null);
  const manager = useRelationshipManager(config, element, { headingRef, sectionRef });
  const relatedIds = new Set((items ?? []).map((n) => n.id));

  return (
    <section ref={sectionRef} className={styles.section} aria-labelledby={headingId} aria-busy={query.isFetching}>
      <div className={styles.sectionHeader}>
        {/* tabIndex -1: destino del foco tras eliminar una fila; no entra en el orden de Tab. */}
        <h3 id={headingId} ref={headingRef} tabIndex={-1} className={styles.sectionTitle}>
          <span className={styles.typeIcon}><Icon name={config.icon} size={16} /></span>
          {title}
          <code className={styles.typeTag}>{config.type}</code>
        </h3>
        {canManage && (
          <button
            type="button"
            className={`${common.button} ${common.buttonSmall}`}
            onClick={manager.openAdd}
            disabled={!canCreate || manager.busy || !query.isSuccess}
          >
            <Icon name="plus" size={14} />
            {config.add.open}
          </button>
        )}
      </div>
      <p className={styles.sectionHint}>{description}</p>

      {manager.result && (
        <Notice tone={manager.result.tone} title={manager.result.title} details={manager.result.details} assertive={manager.result.assertive} onDismiss={manager.clearResult}>
          {manager.result.message}
        </Notice>
      )}

      {query.isPending && (
        <div className={styles.loading} role="status" aria-label="Cargando relaciones">
          <Skeleton width="60%" />
          <Skeleton width="45%" />
        </div>
      )}
      {query.isError && (
        <div className={styles.loadError} role="alert">
          <p><strong>{loadErrorTitle}</strong> {query.error?.message}</p>
          <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={() => query.refetch()} disabled={query.isFetching}>
            <Icon name="refresh" size={14} />
            {query.isFetching ? 'Reintentando…' : 'Reintentar'}
          </button>
        </div>
      )}
      {query.isSuccess && (items.length === 0 ? (
        <p className={styles.empty}>{emptyText}</p>
      ) : (
        <ul className={styles.list}>
          {items.map((n) => {
            const removingThis = manager.pendingRemoveId === n.id;
            return (
              <li key={n.id} className={styles.row}>
                <NeighborSummary neighbor={n} fromSearch={fromSearch} icon={config.icon} iconTitle={config.symbolLabel} />
                {canManage && (
                  <button
                    type="button"
                    className={`${common.button} ${common.buttonSmall}`}
                    onClick={() => manager.startRemove(n)}
                    data-relationship-id={n.id}
                    disabled={locked || manager.busy}
                    aria-label={config.remove.action(n)}
                  >
                    {removingThis ? config.remove.pending : 'Eliminar'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ))}

      {children}

      <Dialog
        open={manager.adding}
        title={config.add.title}
        wide
        onDismiss={manager.closeAdd}
        dismissDisabled={manager.addPending}
        busy={manager.addPending}
        footer={(
          <>
            <button type="button" className={common.button} onClick={manager.closeAdd} disabled={manager.addPending}>Cancelar</button>
            <button
              type="button"
              className={`${common.button} ${common.buttonPrimary}`}
              onClick={manager.submitAdd}
              disabled={!manager.selected || manager.addPending}
            >
              {manager.addPending ? config.add.pending : config.add.submit}
            </button>
          </>
        )}
      >
        <p>{config.add.intro(element)}</p>
        <ElementPicker
          label={config.add.pickerLabel}
          excludeId={element.id}
          relatedIds={relatedIds}
          relatedLabel={config.relatedLabel}
          value={manager.selected}
          onChange={manager.select}
          disabled={manager.addPending}
        />
        {manager.selected && (
          <p className={styles.preview} role="status">
            <Icon name={config.icon} size={16} />
            {config.add.preview(element, manager.selected)}
          </p>
        )}
        <p className={styles.dialogNote}>{config.add.note}</p>
        {manager.addError && (
          <Notice
            tone="danger"
            title={config.add.failed}
            details={manager.addError.status === 404 || manager.addError.status === 409 ? [REFRESHED_DETAIL] : []}
          >
            {manager.addError.message}
          </Notice>
        )}
      </Dialog>

      <ConfirmDialog
        open={manager.removing !== null}
        title={config.remove.title}
        confirmLabel={config.remove.confirm}
        pendingLabel={config.remove.pending}
        pending={manager.removePending}
        onCancel={manager.cancelRemove}
        onConfirm={manager.confirmRemove}
        fallbackFocusRef={headingRef}
        preferFallbackFocus={manager.rowRemoved}
      >
        {manager.removing && config.remove.body(element, manager.removing)}
      </ConfirmDialog>
    </section>
  );
}

/** Otro elemento de la relación: nombre (enlace a su detalle), tipo, estado e identificador. */
function NeighborSummary({ neighbor, fromSearch, icon, iconTitle, reversed = false }) {
  return (
    <div className={styles.neighbor}>
      <span className={`${styles.typeIcon} ${reversed ? styles.typeIconReversed : ''}`}>
        <Icon name={icon} size={16} title={iconTitle} />
      </span>
      <div className={styles.neighborMain}>
        <Link to={`/elements/${neighbor.id}`} state={{ fromSearch }} className={styles.neighborName}>{neighbor.name}</Link>
        <span className={styles.neighborMeta}>
          {kindLabel(neighbor.kind)}
          <ElementStatusBadge status={neighbor.status} />
          <code className={styles.neighborId}>{neighbor.id}</code>
        </span>
      </div>
    </div>
  );
}
