import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';

import { Icon } from '../../components/common/Icon.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import { ElementStatusBadge } from '../../components/common/StatusBadge.jsx';
import { PageHeader } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { kindLabel } from '../../utils/format.js';
import { isUuid } from '../../utils/uuid.js';
import layout from '../elements/elements.module.css';
import { ElementSearchPicker } from '../elements/ElementSearchPicker.jsx';
import { elementKeys, useElement } from '../elements/useElements.js';
import { IncidentForm } from './IncidentForm.jsx';
import { buildCreatePayload, emptyIncidentValues, severityLabel } from './incidentModel.js';
import { useCreateIncident } from './useIncidents.js';
import styles from './incidents.module.css';

/**
 * Registro de un incidente: POST /api/incidents.
 *
 * - El elemento afectado (OCCURRED_ON) se elige aquí y ya no se puede cambiar
 *   después. `?elementId=<uuid>` lo preselecciona (p. ej. desde el detalle del
 *   elemento); nunca envía nada por sí solo.
 * - Se admiten elementos activos e inactivos (el backend lo permite, 6.6):
 *   uno inactivo muestra un aviso informativo, sin bloquear el registro.
 * - Sin respuesta del backend (resultado ambiguo) no se repite el envío: el
 *   identificador lo genera el servidor y repetirlo podría duplicar el incidente.
 */
export function IncidentCreatePage() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const fromSearch = typeof location.state?.fromSearch === 'string' ? location.state.fromSearch : '';
  const backTo = `/incidents${fromSearch}`;
  const mutation = useCreateIncident();
  const [chosenId, setChosenId] = useState(() => searchParams.get('elementId'));
  const preselected = useRef(chosenId !== null);
  const [created, setCreated] = useState(null);
  const [formKey, setFormKey] = useState(0);
  const [missingElement, setMissingElement] = useState(false);
  const elementHeadingRef = useRef(null);
  const elementHeadingId = useId();

  const validId = chosenId !== null && isUuid(chosenId) ? chosenId.toLowerCase() : null;
  const elementQuery = useElement(validId, { enabled: validId !== null });
  const element = validId && elementQuery.isSuccess ? elementQuery.data : null;

  const pick = (picked) => {
    // El listado ya trae el elemento completo: el detalle se sirve desde la caché.
    queryClient.setQueryData(elementKeys.detail(picked.id), picked);
    setChosenId(picked.id);
    setMissingElement(false);
  };

  const changeElement = () => {
    if (mutation.isPending) return;
    setChosenId(null);
  };

  const submit = async (values) => {
    if (!element) {
      setMissingElement(true);
      elementHeadingRef.current?.focus();
      throw new Error('Falta el elemento afectado.');
    }
    const incident = await mutation.mutateAsync(buildCreatePayload(values, element.id));
    setCreated(incident);
  };

  const registerAnother = () => {
    mutation.reset();
    setCreated(null);
    setFormKey((k) => k + 1);
  };

  return (
    <>
      <Link to={backTo} className={layout.backLink}>
        <Icon name="arrowLeft" size={16} />
        Volver a incidentes
      </Link>
      <PageHeader
        title="Registrar incidente"
        description="Alta de un incidente sobre el elemento afectado. El elemento no se puede cambiar después; el técnico se asigna desde el detalle del incidente."
      />
      {created ? (
        <section className={`${common.card} ${layout.formCard}`} aria-label="Incidente registrado">
          <div className={layout.created}>
            <Notice tone="success" title={`«${created.title}» se ha registrado.`}>
              Gravedad {severityLabel(created.severity).toLowerCase()} · estado abierto
              {created.element && <> · elemento «{created.element.name}»</>} · identificador <code>{created.id}</code>
            </Notice>
            <div className={layout.createdActions}>
              <Link to={`/incidents/${created.id}`} state={{ fromSearch }} className={`${common.button} ${common.buttonPrimary}`}>
                Ver incidente
              </Link>
              <button type="button" className={common.button} onClick={registerAnother}>Registrar otro</button>
              <Link to={backTo} className={common.button}>Ir al inventario</Link>
            </div>
          </div>
        </section>
      ) : (
        <div className={styles.createGrid}>
          <section className={`${common.card} ${layout.formCard}`} aria-labelledby={elementHeadingId}>
            <h2 id={elementHeadingId} ref={elementHeadingRef} tabIndex={-1} className={styles.stepTitle}>1. Elemento afectado</h2>
            {missingElement && !element && (
              <Notice tone="danger" title="Elige el elemento afectado">
                Todo incidente se registra sobre un elemento (relación OCCURRED_ON).
              </Notice>
            )}
            <ElementChoice
              chosenId={chosenId}
              validId={validId}
              query={elementQuery}
              element={element}
              onPick={pick}
              onChange={changeElement}
              locked={mutation.isPending}
            />
          </section>

          <section className={`${common.card} ${layout.formCard}`} aria-label="Datos del incidente">
            <h2 className={styles.stepTitle}>2. Datos del incidente</h2>
            <IncidentForm
              key={formKey}
              mode="create"
              initialValues={emptyIncidentValues()}
              onSubmit={submit}
              onCancel={() => navigate(backTo)}
              pending={mutation.isPending}
              serverError={mutation.error}
              submitLabel="Registrar incidente"
              pendingLabel="Registrando…"
              autoFocus={preselected.current || formKey > 0}
              ambiguousAction={element && (
                <p>
                  <Link to={`/incidents?elementId=${element.id}`}>Consultar los incidentes de «{element.name}»</Link>
                </p>
              )}
            />
          </section>
        </div>
      )}
    </>
  );
}

function ElementChoice({ chosenId, validId, query, element, onPick, onChange, locked }) {
  const changeButton = (
    <button type="button" className={common.button} onClick={onChange} disabled={locked}>
      Elegir otro elemento
    </button>
  );

  if (chosenId === null) {
    return (
      <ElementSearchPicker
        title="Buscar el elemento"
        description="Se admiten elementos activos e inactivos. Cada resultado muestra su tipo, su estado y su identificador."
        actionLabel="Seleccionar"
        actionName={(e) => `Seleccionar «${e.name}» (${e.id}) como elemento afectado`}
        onPick={onPick}
        withFilters
      />
    );
  }
  if (validId === null) {
    return (
      <div className={styles.section}>
        <Notice tone="danger" title="Identificador no válido">
          El enlace no contiene un identificador de elemento válido.
        </Notice>
        <div>{changeButton}</div>
      </div>
    );
  }
  if (query.isPending) return <p role="status" className={layout.muted}>Cargando el elemento…</p>;
  if (query.isError) {
    return (
      <div className={styles.section}>
        <Notice tone="danger" title={query.error.status === 404 ? 'Elemento no encontrado' : 'No se pudo cargar el elemento'}>
          {query.error.message}
        </Notice>
        <div className={styles.actions}>
          {query.error.status !== 404 && query.error.status !== 400 && (
            <button type="button" className={common.button} onClick={() => query.refetch()} disabled={query.isFetching}>
              {query.isFetching ? 'Reintentando…' : 'Reintentar'}
            </button>
          )}
          {changeButton}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.section}>
      <div className={styles.chosen}>
        <div className={styles.subject}>
          <span className={styles.subjectName}>{element.name}</span>
          <span className={styles.subjectMeta}>
            {kindLabel(element.kind)}
            <ElementStatusBadge status={element.status} />
            <code className={styles.uuid}>{element.id}</code>
          </span>
        </div>
        {changeButton}
      </div>
      {element.status === 'inactive' && (
        <Notice tone="info" title="El elemento está inactivo">
          Se puede registrar el incidente igualmente (por ejemplo, para documentar una falla anterior a su baja).
          Los elementos inactivos no participan en el análisis de impacto.
        </Notice>
      )}
    </div>
  );
}
