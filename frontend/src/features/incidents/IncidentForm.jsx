import { useEffect, useId, useRef, useState } from 'react';

import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import common from '../../components/common/common.module.css';
import form from '../../components/common/form.module.css';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard.js';
import { INCIDENT_SEVERITIES } from '../../services/api/contracts.js';
import { hasIncidentChanges, SEVERITY_LABELS, validateIncidentValues } from './incidentModel.js';

const FIELD_ORDER = ['title', 'severity', 'description'];

/**
 * Formulario de Incident para alta y edición: title, severity y description,
 * los únicos campos que el usuario asigna (el elemento se elige fuera, solo
 * al crear; estado, fechas y técnico los gestiona el backend).
 *
 * - Comprobación previa (obligatorios y catálogo) y, después, el error del
 *   servidor tal cual, sin perder lo escrito.
 * - Un único envío a la vez (bloqueo síncrono además de `pending`).
 * - Cambios sin guardar: confirmación al cancelar, al navegar y al cerrar la pestaña.
 * - Escritura ambigua (sin respuesta): aviso de resultado no confirmado, nunca de fallo.
 *
 * @param {object} props
 * @param {'create'|'edit'} props.mode
 * @param {(values) => Promise<unknown>} props.onSubmit Debe rechazar si la operación falla.
 * @param {import('react').ReactNode} [props.ambiguousAction] Acción para comprobar el resultado (alta ambigua).
 * @param {boolean} [props.autoFocus] Foco inicial en el título.
 */
export function IncidentForm({
  mode, initialValues, onSubmit, onCancel, pending, serverError, submitLabel, pendingLabel, ambiguousAction, autoFocus = true, note,
}) {
  const [values, setValues] = useState(initialValues);
  const [errors, setErrors] = useState({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const inFlight = useRef(false);
  const fieldRefs = useRef({});
  const ids = { title: useId(), severity: useId(), description: useId() };

  const dirty = hasIncidentChanges(initialValues, values);
  const { blocker, allowNextNavigation } = useUnsavedChangesGuard(dirty);

  useEffect(() => {
    if (autoFocus) fieldRefs.current.title?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const setField = (field) => (event) => {
    const { value } = event.target;
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      const remaining = validateIncidentValues({ ...values, [field]: value });
      if (remaining[field]) next[field] = remaining[field];
      else delete next[field];
      return next;
    });
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (inFlight.current || pending) return;
    const found = validateIncidentValues(values);
    setErrors(found);
    const firstInvalid = FIELD_ORDER.find((f) => found[f]);
    if (firstInvalid) {
      fieldRefs.current[firstInvalid]?.focus();
      return;
    }
    if (mode === 'edit' && !dirty) return;
    inFlight.current = true;
    try {
      await onSubmit(values);
      allowNextNavigation();
    } catch {
      // El error se muestra con `serverError` (o lo gestiona quien llama); los valores se conservan.
    } finally {
      inFlight.current = false;
    }
  };

  const handleCancel = () => {
    if (pending) return;
    if (dirty) {
      setConfirmDiscard(true);
      return;
    }
    allowNextNavigation();
    onCancel();
  };

  const describedBy = (field, hint) => [errors[field] && `${ids[field]}-error`, hint && `${ids[field]}-hint`].filter(Boolean).join(' ') || undefined;
  const fieldError = (field) => errors[field] && <p id={`${ids[field]}-error`} className={form.error}>{errors[field]}</p>;
  const control = (field) => ({
    id: ids[field],
    ref: (node) => { fieldRefs.current[field] = node; },
    className: form.control,
    value: values[field],
    onChange: setField(field),
    'aria-invalid': errors[field] ? true : undefined,
  });
  const noChanges = mode === 'edit' && !dirty;

  return (
    <form className={form.form} onSubmit={handleSubmit} noValidate aria-busy={pending}>
      {serverError && (serverError.ambiguous ? (
        <Notice
          tone="warning"
          assertive
          title={mode === 'create' ? 'No se pudo confirmar el registro del incidente' : 'No se pudo confirmar si los cambios se guardaron'}
          details={[mode === 'create'
            ? 'El identificador lo genera el backend: si el primer envío se aplicó y lo repites, habrá dos incidentes. Comprueba el inventario antes de repetirlo.'
            : 'Los datos se han vuelto a consultar, pero pueden no reflejar todavía esta operación si el backend sigue procesándola. Si los cambios ya se aplicaron, volver a guardarlos deja los mismos valores.']}
        >
          {serverError.message}
        </Notice>
      ) : (
        <Notice tone="danger" title={mode === 'create' ? 'No se pudo registrar el incidente' : 'No se pudieron guardar los cambios'}>
          {serverError.message}
        </Notice>
      ))}
      {serverError?.ambiguous && ambiguousAction}

      <fieldset className={form.fieldset} disabled={pending}>
        <legend className="visually-hidden">Datos del incidente</legend>

        <div className={`${form.field} ${form.fieldWide}`}>
          <label htmlFor={ids.title} className={form.label}>
            Título<span className={form.required} aria-hidden="true">*</span>
          </label>
          <input {...control('title')} type="text" autoComplete="off" required aria-required="true" aria-describedby={describedBy('title')} />
          {fieldError('title')}
        </div>

        <div className={form.field}>
          <label htmlFor={ids.severity} className={form.label}>
            Gravedad<span className={form.required} aria-hidden="true">*</span>
          </label>
          <select {...control('severity')} required aria-required="true" aria-describedby={describedBy('severity')}>
            {mode === 'create' && <option value="">Selecciona la gravedad</option>}
            {INCIDENT_SEVERITIES.map((s) => <option key={s} value={s}>{SEVERITY_LABELS[s]}</option>)}
          </select>
          {fieldError('severity')}
        </div>

        <div className={`${form.field} ${form.fieldWide}`}>
          <label htmlFor={ids.description} className={form.label}>
            Descripción<span className={form.optional}>(opcional)</span>
          </label>
          <textarea {...control('description')} rows={4} aria-describedby={describedBy('description', mode === 'edit')} />
          {mode === 'edit' && <p id={`${ids.description}-hint`} className={form.hint}>Déjalo vacío para eliminar la descripción.</p>}
        </div>
      </fieldset>

      <div className={form.actions}>
        <p className={form.actionsNote}>
          {note ?? (mode === 'create'
            ? 'El identificador, el estado (abierto) y las fechas los asigna el backend.'
            : noChanges ? 'No hay cambios que guardar.' : 'Hay cambios sin guardar.')}
        </p>
        <button type="button" className={common.button} onClick={handleCancel} disabled={pending}>Cancelar</button>
        <button type="submit" className={`${common.button} ${common.buttonPrimary}`} disabled={pending || noChanges}>
          {pending ? pendingLabel : submitLabel}
        </button>
      </div>

      <ConfirmDialog
        open={confirmDiscard}
        title="¿Descartar los cambios?"
        confirmLabel="Descartar cambios"
        cancelLabel="Seguir editando"
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          allowNextNavigation();
          onCancel();
        }}
      >
        <p>Los cambios que no se han guardado se perderán.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={blocker.state === 'blocked'}
        title="¿Salir sin guardar?"
        confirmLabel="Salir sin guardar"
        cancelLabel="Seguir editando"
        onCancel={() => blocker.reset?.()}
        onConfirm={() => blocker.proceed?.()}
      >
        <p>Hay cambios sin guardar en el formulario. Si sales ahora, se perderán.</p>
      </ConfirmDialog>
    </form>
  );
}
