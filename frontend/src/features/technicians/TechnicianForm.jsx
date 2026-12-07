import { useEffect, useId, useRef, useState } from 'react';

import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import common from '../../components/common/common.module.css';
import form from '../../components/common/form.module.css';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard.js';
import { hasTechnicianChanges, validateTechnicianValues } from './technicianModel.js';

const FIELD_ORDER = ['name', 'specialty', 'email'];

/**
 * Formulario de Technician para alta y edición (mismo patrón que ElementForm).
 *
 * - Solo name, specialty y email: nunca id ni active (los gestiona el backend).
 * - Comprobación previa con las reglas del backend; después, el error del
 *   servidor tal cual, sin borrar lo escrito.
 * - 409 por email repetido: además del aviso, el error se marca en el campo
 *   Email y el foco va a él para corregirlo.
 * - Un único envío a la vez; cambios sin guardar protegidos (cancelar,
 *   navegación interna y cierre o recarga de la pestaña).
 */
export function TechnicianForm({ mode, initialValues, onSubmit, onCancel, pending, serverError, submitLabel, pendingLabel }) {
  const [values, setValues] = useState(initialValues);
  const [errors, setErrors] = useState({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const inFlight = useRef(false);
  const fieldRefs = useRef({});
  const ids = { name: useId(), specialty: useId(), email: useId() };

  const dirty = hasTechnicianChanges(initialValues, values);
  const { blocker, allowNextNavigation } = useUnsavedChangesGuard(dirty);

  useEffect(() => {
    fieldRefs.current.name?.focus();
  }, []);

  // Email en uso por otro técnico (409): error en el campo y foco para corregirlo.
  useEffect(() => {
    if (serverError?.status === 409 && values.email.trim() !== '') {
      setErrors((current) => ({ ...current, email: serverError.message }));
      fieldRefs.current.email?.focus();
    }
    // Solo cuando llega un error nuevo del servidor (no al escribir).
  }, [serverError]);

  const setField = (field) => (event) => {
    const { value } = event.target;
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      const remaining = validateTechnicianValues({ ...values, [field]: value });
      if (remaining[field]) next[field] = remaining[field];
      else delete next[field];
      return next;
    });
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (inFlight.current || pending) return;
    const found = validateTechnicianValues(values);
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
      // El error se muestra con `serverError`; los valores se conservan.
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
          title={mode === 'create' ? 'No se pudo confirmar el registro del técnico' : 'No se pudo confirmar si los cambios se guardaron'}
          details={[mode === 'create'
            ? 'El registro pudo aplicarse. Repetirlo podría crear un técnico duplicado (el nombre no es único). Busca el técnico en el listado antes de volver a registrarlo.'
            : 'Los datos del técnico se han vuelto a consultar, pero pueden no reflejar todavía estos cambios si el backend sigue procesándolos. Si ya se aplicaron, volver a guardarlos deja los mismos valores; compruébalo (Cancelar muestra los datos actuales) antes de repetirlo.']}
        >
          {serverError.message}
        </Notice>
      ) : (
        <Notice tone="danger" title={mode === 'create' ? 'No se pudo registrar el técnico' : 'No se pudieron guardar los cambios'}>
          {serverError.message}
        </Notice>
      ))}

      <fieldset className={form.fieldset} disabled={pending}>
        <legend className="visually-hidden">Datos del técnico</legend>

        <div className={form.field}>
          <label htmlFor={ids.name} className={form.label}>
            Nombre<span className={form.required} aria-hidden="true">*</span>
          </label>
          <input {...control('name')} type="text" autoComplete="off" required aria-required="true" aria-describedby={describedBy('name')} />
          {fieldError('name')}
        </div>

        <div className={form.field}>
          <label htmlFor={ids.specialty} className={form.label}>
            Especialidad<span className={form.optional}>(opcional)</span>
          </label>
          <input {...control('specialty')} type="text" autoComplete="off" aria-describedby={describedBy('specialty', mode === 'edit')} />
          {mode === 'edit' && <p id={`${ids.specialty}-hint`} className={form.hint}>Déjalo vacío para eliminar la especialidad.</p>}
        </div>

        <div className={`${form.field} ${form.fieldWide}`}>
          <label htmlFor={ids.email} className={form.label}>
            Email<span className={form.optional}>(opcional)</span>
          </label>
          <input {...control('email')} type="email" autoComplete="off" inputMode="email" aria-describedby={describedBy('email', true)} />
          <p id={`${ids.email}-hint`} className={form.hint}>
            Se guarda en minúsculas y no puede repetirse entre técnicos.{mode === 'edit' ? ' Déjalo vacío para eliminarlo.' : ''}
          </p>
          {fieldError('email')}
        </div>
      </fieldset>

      <div className={form.actions}>
        <p className={form.actionsNote}>
          {mode === 'create'
            ? 'El identificador lo asigna el backend; el técnico se registra como activo.'
            : noChanges ? 'No hay cambios que guardar.' : 'Hay cambios sin guardar.'}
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
