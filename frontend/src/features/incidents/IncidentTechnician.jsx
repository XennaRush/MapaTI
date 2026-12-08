import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';

import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { Dialog } from '../../components/common/Dialog.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import { Badge } from '../../components/common/StatusBadge.jsx';
import common from '../../components/common/common.module.css';
import { TECHNICIAN_SEARCH_MAX_LENGTH } from '../../services/api/contracts.js';
import { useCan } from '../auth/permissions.js';
import { technicianKeys, useActiveTechnicianOptions } from '../technicians/useTechnicians.js';
import { canChangeAssignment, failureResult, incidentStatusLabel } from './incidentModel.js';
import { useAssignTechnician, useUnassignTechnician } from './useIncidents.js';
import styles from './incidents.module.css';

export const TECHNICIAN_PAGE_SIZE = 10;
const SEARCH_DEBOUNCE_MS = 300;

/**
 * Técnico asignado (ASSIGNED_TO, 0..1) y su gestión:
 * - Asignar / reasignar: PUT /api/incidents/:id/technician, que SUSTITUYE la
 *   asignación anterior en una sola operación (no se desasigna antes).
 * - Desasignar: DELETE /api/incidents/:id/technician, con confirmación.
 * - Solo en incidentes open o in_progress (6.11). Resueltos y cerrados
 *   conservan el técnico como registro.
 * - Un técnico desactivado sigue apareciendo como asignado (la asignación se
 *   conserva) y se puede desasignar, pero el selector solo ofrece activos.
 * - El detalle del incidente no incluye el email del técnico, ni se muestra.
 * - El nombre enlaza con la ficha del técnico (/technicians/:id).
 * - RBAC V1: asignar, reasignar y desasignar exigen `incidents:assign`; sin
 *   él solo se muestra el técnico asignado.
 *
 * @param {object} props
 * @param {object} props.incident
 * @param {boolean} props.locked Otra operación del incidente en curso (o edición).
 * @param {(result: object) => void} props.onResult Resultado para mostrar con <Notice>.
 */
export function IncidentTechnician({ incident, locked, onResult, headingRef }) {
  const queryClient = useQueryClient();
  const assign = useAssignTechnician();
  const unassign = useUnassignTechnician();
  const [picking, setPicking] = useState(false);
  const [assignError, setAssignError] = useState(null);
  const [confirmUnassign, setConfirmUnassign] = useState(false);
  const lock = useRef(false);
  const headingId = useId();
  const technician = incident.technician;
  const mayAssign = useCan()('incidents:assign');
  const changeable = mayAssign && canChangeAssignment(incident.status);
  const busy = locked || assign.isPending || unassign.isPending;

  const openPicker = () => {
    if (busy || lock.current) return;
    assign.reset();
    setAssignError(null);
    setPicking(true);
  };

  const closePicker = () => {
    if (lock.current) return;
    setPicking(false);
  };

  const submitAssign = async (selected) => {
    if (lock.current || !selected) return;
    lock.current = true;
    setAssignError(null);
    const replacing = technician;
    try {
      const updated = await assign.mutateAsync({ id: incident.id, technicianId: selected.id });
      setPicking(false);
      const name = updated.technician?.name ?? selected.name;
      onResult({
        tone: 'success',
        title: replacing ? `Técnico reasignado: ahora es «${name}».` : `«${name}» se ha asignado al incidente.`,
      });
    } catch (error) {
      if (error?.ambiguous) {
        setPicking(false);
        onResult(failureResult(error, { unconfirmed: 'No se pudo confirmar la asignación del técnico.' }));
      } else {
        // El diálogo sigue abierto con el motivo (técnico inexistente o inactivo, estado del incidente…).
        // La lista de técnicos se vuelve a pedir: su estado pudo cambiar.
        if (error?.status === 404 || error?.status === 409) queryClient.invalidateQueries({ queryKey: technicianKeys.all });
        setAssignError(error);
      }
    } finally {
      lock.current = false;
    }
  };

  const submitUnassign = async () => {
    if (lock.current || !technician) return;
    lock.current = true;
    try {
      await unassign.mutateAsync({ id: incident.id });
      onResult({ tone: 'success', title: `«${technician.name}» ya no está asignado al incidente.` });
    } catch (error) {
      onResult(failureResult(error, {
        failed: `No se pudo desasignar a «${technician.name}».`,
        unconfirmed: 'No se pudo confirmar la desasignación del técnico.',
      }));
    } finally {
      lock.current = false;
      setConfirmUnassign(false);
    }
  };

  return (
    <section className={styles.section} aria-labelledby={headingId}>
      <div className={styles.sectionHeader}>
        <h2 id={headingId} className={styles.stepTitle}>Técnico asignado</h2>
        {changeable && (
          <div className={styles.actions}>
            <button type="button" className={common.button} onClick={openPicker} disabled={busy}>
              {technician ? 'Reasignar técnico' : 'Asignar técnico'}
            </button>
            {technician && (
              <button type="button" className={common.button} onClick={() => !busy && setConfirmUnassign(true)} disabled={busy}>
                {unassign.isPending ? 'Desasignando…' : 'Desasignar'}
              </button>
            )}
          </div>
        )}
      </div>

      {technician ? (
        <div className={styles.subject}>
          <Link to={`/technicians/${technician.id}`} className={styles.subjectName} aria-label={`Ver la ficha del técnico «${technician.name}»`}>
            {technician.name}
          </Link>
          <span className={styles.subjectMeta}>
            <Badge tone={technician.active ? 'success' : 'neutral'}>{technician.active ? 'Activo' : 'Inactivo'}</Badge>
            <code className={styles.uuid}>{technician.id}</code>
          </span>
          {!technician.active && (
            <p className={styles.note}>
              El técnico está inactivo: conserva esta asignación, pero no admite asignaciones nuevas.
            </p>
          )}
        </div>
      ) : (
        <p className={styles.note}>Sin técnico asignado.</p>
      )}
      {!changeable && (
        <p className={styles.note}>
          El incidente está {incidentStatusLabel(incident.status).toLowerCase()}: la asignación ya no se puede cambiar y se conserva como registro.
        </p>
      )}

      {picking && (
        <TechnicianPickerDialog
          incident={incident}
          pending={assign.isPending}
          error={assignError}
          onCancel={closePicker}
          onConfirm={submitAssign}
          fallbackFocusRef={headingRef}
        />
      )}

      <ConfirmDialog
        open={confirmUnassign}
        title="¿Desasignar el técnico?"
        confirmLabel="Desasignar"
        pendingLabel="Desasignando…"
        pending={unassign.isPending}
        onCancel={() => !lock.current && setConfirmUnassign(false)}
        onConfirm={submitUnassign}
        fallbackFocusRef={headingRef}
      >
        <p>
          <strong>{technician?.name}</strong> dejará de estar asignado a este incidente. El técnico no se
          elimina ni cambia su estado{technician && !technician.active ? '; al estar inactivo, no podrá volver a asignarse mientras siga así' : ''}.
        </p>
      </ConfirmDialog>
    </section>
  );
}

/**
 * Selector de técnicos ACTIVOS (GET /api/technicians?active=true): búsqueda
 * por nombre (no por email), paginado, con nombre, especialidad (si existe) e
 * identificador. Confirmar envía una sola petición PUT. Comparte consulta y
 * caché con la administración de técnicos (useActiveTechnicianOptions), sin
 * recibir el email. Nunca crea técnicos.
 */
function TechnicianPickerDialog({ incident, pending, error, onCancel, onConfirm, fallbackFocusRef }) {
  const current = incident.technician;
  const inputId = useId();
  const searchRef = useRef(null);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    const trimmed = text.trim();
    if (trimmed === search) return undefined;
    const timer = setTimeout(() => {
      setSearch(trimmed);
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, search]);

  const query = useActiveTechnicianOptions({ page, limit: TECHNICIAN_PAGE_SIZE, search });
  const items = query.data?.items ?? [];
  const pagination = query.data?.pagination;
  const searching = query.isFetching || text.trim() !== search;
  const verb = current ? 'Reasignar' : 'Asignar';

  return (
    <Dialog
      open
      wide
      title={current ? 'Reasignar técnico' : 'Asignar técnico'}
      initialFocusRef={searchRef}
      fallbackFocusRef={fallbackFocusRef}
      onDismiss={onCancel}
      dismissDisabled={pending}
      busy={pending}
      footer={(
        <>
          <button type="button" className={common.button} onClick={onCancel} disabled={pending}>Cancelar</button>
          <button
            type="button"
            className={`${common.button} ${common.buttonPrimary}`}
            onClick={() => onConfirm(selected)}
            disabled={pending || !selected}
          >
            {pending ? (current ? 'Reasignando…' : 'Asignando…') : selected ? `${verb} a «${selected.name}»` : verb}
          </button>
        </>
      )}
    >
      {current ? (
        <p>
          Asignado actualmente: <strong>{current.name}</strong>{!current.active && ' (inactivo)'}. Al reasignar, el
          nuevo técnico lo sustituye en una sola operación.
        </p>
      ) : (
        <p>Elige un técnico activo para «{incident.title}».</p>
      )}
      {error && <Notice tone="danger" title={`No se pudo ${verb.toLowerCase()} el técnico`}>{error.message}</Notice>}

      <div className={styles.searchField}>
        <label htmlFor={inputId} className={styles.searchLabel}>Buscar técnico por nombre</label>
        <input
          id={inputId}
          ref={searchRef}
          type="search"
          className={styles.searchInput}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={TECHNICIAN_SEARCH_MAX_LENGTH}
          autoComplete="off"
          disabled={pending}
        />
      </div>

      <div aria-busy={searching}>
        {query.isPending && <p role="status" className={styles.note}>Buscando técnicos…</p>}
        {query.isError && (
          <div role="alert">
            <p><strong>No se pudieron cargar los técnicos.</strong> {query.error?.message}</p>
            <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={() => query.refetch()} disabled={query.isFetching}>
              {query.isFetching ? 'Reintentando…' : 'Reintentar'}
            </button>
          </div>
        )}
        {query.isSuccess && (
          <>
            <p role="status" className="visually-hidden">
              {searching ? 'Buscando técnicos…' : `${pagination.total} ${pagination.total === 1 ? 'técnico activo encontrado' : 'técnicos activos encontrados'}.`}
            </p>
            {items.length === 0 ? (
              search ? (
                <p className={styles.note}>Ningún técnico activo coincide con «{search}».</p>
              ) : (
                <div className={styles.section}>
                  <p><strong>No hay técnicos activos disponibles.</strong></p>
                  <p className={styles.note}>
                    Registra un técnico o reactiva uno inactivo en la administración de técnicos y vuelve a
                    consultar. Desde aquí solo se asignan técnicos existentes.
                  </p>
                  <div className={styles.actions}>
                    <Link to="/technicians" className={`${common.button} ${common.buttonSmall}`}>Ir a la administración de técnicos</Link>
                    <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={() => query.refetch()} disabled={query.isFetching}>
                      {query.isFetching ? 'Consultando…' : 'Volver a consultar'}
                    </button>
                  </div>
                </div>
              )
            ) : (
              <ul className={styles.techList} aria-label="Técnicos activos">
                {items.map((t) => {
                  const isCurrent = current?.id === t.id;
                  const isSelected = selected?.id === t.id;
                  return (
                    <li key={t.id} className={`${styles.techItem} ${isSelected ? styles.techItemSelected : ''}`}>
                      <div className={styles.subject}>
                        <span className={styles.subjectName}>{t.name}</span>
                        <span className={styles.subjectMeta}>
                          {t.specialty ?? 'Sin especialidad registrada'}
                          <code className={styles.uuid}>{t.id}</code>
                        </span>
                      </div>
                      {isCurrent ? (
                        <span className={styles.note}>Asignado actualmente</span>
                      ) : (
                        <button
                          type="button"
                          className={`${common.button} ${common.buttonSmall}`}
                          aria-pressed={isSelected}
                          aria-label={`Elegir a «${t.name}» (${t.id})`}
                          onClick={() => setSelected(t)}
                          disabled={pending}
                        >
                          {isSelected ? 'Elegido' : 'Elegir'}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {pagination.totalPages > 1 && (
              <div className={styles.techPager}>
                <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={!pagination.hasPreviousPage || query.isFetching}>
                  Anteriores
                </button>
                <span>Página {pagination.page} de {pagination.totalPages}</span>
                <button type="button" className={`${common.button} ${common.buttonSmall}`} onClick={() => setPage((p) => p + 1)} disabled={!pagination.hasNextPage || query.isFetching}>
                  Siguientes
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
