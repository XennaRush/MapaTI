import { useEffect, useId, useRef, useState } from 'react';

import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import common from '../../components/common/common.module.css';
import form from '../../components/common/form.module.css';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard.js';
import { ELEMENT_KINDS } from '../../services/api/contracts.js';
import { KIND_LABELS } from '../../utils/format.js';
import { hasFormChanges, validateFormValues } from './elementForm.js';

const FIELD_ORDER = ['name', 'kind', 'description', 'location'];

/**
 * Formulario de Element para alta y edición.
 *
 * - Solo los campos que admite el backend: name, kind, description, location.
 * - Comprobación previa (obligatorios y catálogo) y, después, el error del
 *   servidor tal cual, sin borrar lo escrito: el formulario no se desmonta.
 * - Un único envío a la vez: bloqueo síncrono además del estado `pending`.
 * - Cambios sin guardar: confirmación al cancelar, al navegar y al cerrar la pestaña.
 *
 * @param {object} props
 * @param {'create'|'edit'} props.mode
 * @param {import('./elementForm.js').ElementFormValues} props.initialValues
 * @param {(values) => Promise<unknown>} props.onSubmit Debe rechazar si la operación falla.
 * @param {() => void} props.onCancel
 * @param {boolean} props.pending
 * @param {Error|null} props.serverError
 */
export function ElementForm({ mode, initialValues, onSubmit, onCancel, pending, serverError, submitLabel, pendingLabel }) {
  const [values, setValues] = useState(initialValues);
  const [errors, setErrors] = useState({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const inFlight = useRef(false);
  const fieldRefs = useRef({});
  const ids = { name: useId(), kind: useId(), description: useId(), location: useId() };

  const dirty = hasFormChanges(initialValues, values);
  const { blocker, allowNextNavigation } = useUnsavedChangesGuard(dirty);

  useEffect(() => {
    fieldRefs.current.name?.focus();
  }, []);

  const setField = (field) => (event) => {
    const { value } = event.target;
    setValues((current) => ({ ...current, [field]: value }));
    // El error de un campo desaparece en cuanto se corrige.
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      const remaining = validateFormValues({ ...values, [field]: value });
      if (remaining[field]) next[field] = remaining[field];
      else delete next[field];
      return next;
    });
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (inFlight.current || pending) return;
    const found = validateFormValues(values);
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
        // Sin respuesta del backend: la operación pudo aplicarse. No se presenta como fallo.
        <Notice
          tone="warning"
          assertive
          title={mode === 'create' ? 'No se pudo confirmar el registro' : 'No se pudo confirmar si los cambios se guardaron'}
          details={[mode === 'create'
            ? 'El nombre no es único: si el primer envío se aplicó y vuelves a registrarlo, habrá dos elementos. Comprueba el inventario antes de repetirlo.'
            : 'Si los cambios ya se aplicaron, volver a guardarlos deja los mismos valores.']}
        >
          {serverError.message}
        </Notice>
      ) : (
        <Notice tone="danger" title={mode === 'create' ? 'No se pudo registrar el elemento' : 'No se pudieron guardar los cambios'}>
          {serverError.message}
        </Notice>
      ))}

      <fieldset className={form.fieldset} disabled={pending}>
        <legend className="visually-hidden">Datos del elemento</legend>

        <div className={form.field}>
          <label htmlFor={ids.name} className={form.label}>
            Nombre<span className={form.required} aria-hidden="true">*</span>
          </label>
          <input {...control('name')} type="text" autoComplete="off" required aria-required="true" aria-describedby={describedBy('name')} />
          {fieldError('name')}
        </div>

        <div className={form.field}>
          <label htmlFor={ids.kind} className={form.label}>
            Tipo<span className={form.required} aria-hidden="true">*</span>
          </label>
          <select {...control('kind')} required aria-required="true" aria-describedby={describedBy('kind')}>
            {mode === 'create' && <option value="">Selecciona un tipo</option>}
            {ELEMENT_KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
          </select>
          {fieldError('kind')}
        </div>

        <div className={`${form.field} ${form.fieldWide}`}>
          <label htmlFor={ids.description} className={form.label}>
            Descripción<span className={form.optional}>(opcional)</span>
          </label>
          <textarea {...control('description')} rows={3} aria-describedby={describedBy('description', mode === 'edit')} />
          {mode === 'edit' && <p id={`${ids.description}-hint`} className={form.hint}>Déjalo vacío para eliminar la descripción.</p>}
        </div>

        <div className={`${form.field} ${form.fieldWide}`}>
          <label htmlFor={ids.location} className={form.label}>
            Ubicación<span className={form.optional}>(opcional)</span>
          </label>
          <input {...control('location')} type="text" autoComplete="off" aria-describedby={describedBy('location', mode === 'edit')} />
          {mode === 'edit' && <p id={`${ids.location}-hint`} className={form.hint}>Déjalo vacío para eliminar la ubicación.</p>}
        </div>
      </fieldset>

      <div className={form.actions}>
        <p className={form.actionsNote}>
          {mode === 'create'
            ? 'El identificador y las fechas los asigna el backend; el elemento se registra como activo.'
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
