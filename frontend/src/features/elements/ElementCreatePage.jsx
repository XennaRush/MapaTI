import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';

import { Icon } from '../../components/common/Icon.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import { PageHeader } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { kindLabel } from '../../utils/format.js';
import { ElementForm } from './ElementForm.jsx';
import { buildCreatePayload, emptyFormValues } from './elementForm.js';
import { useCreateElement } from './useElements.js';
import styles from './elements.module.css';

/** Registro de un elemento: POST /api/elements. */
export function ElementCreatePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const fromSearch = typeof location.state?.fromSearch === 'string' ? location.state.fromSearch : '';
  const backTo = `/elements${fromSearch}`;
  const mutation = useCreateElement();
  const [created, setCreated] = useState(null);
  // Cambiar la clave vuelve a montar el formulario vacío para «Registrar otro».
  const [formKey, setFormKey] = useState(0);

  const submit = async (values) => {
    const element = await mutation.mutateAsync(buildCreatePayload(values));
    setCreated(element);
  };

  const registerAnother = () => {
    mutation.reset();
    setCreated(null);
    setFormKey((k) => k + 1);
  };

  return (
    <>
      <Link to={backTo} className={styles.backLink}>
        <Icon name="arrowLeft" size={16} />
        Volver a elementos
      </Link>
      <PageHeader
        title="Registrar elemento"
        description="Alta de un componente de la infraestructura. Podrás relacionarlo con otros elementos cuando el módulo de relaciones esté disponible."
      />
      <section className={`${common.card} ${styles.formCard}`} aria-label={created ? 'Elemento registrado' : 'Formulario de registro'}>
        {created ? (
          <div className={styles.created}>
            <Notice tone="success" title={`«${created.name}» se ha registrado.`}>
              {kindLabel(created.kind)} · estado activo · identificador <code>{created.id}</code>
            </Notice>
            <div className={styles.createdActions}>
              <Link to={`/elements/${created.id}`} state={{ fromSearch }} className={`${common.button} ${common.buttonPrimary}`}>
                Ver detalle
              </Link>
              <button type="button" className={common.button} onClick={registerAnother}>Registrar otro</button>
              <Link to={backTo} className={common.button}>Ir al inventario</Link>
            </div>
          </div>
        ) : (
          <ElementForm
            key={formKey}
            mode="create"
            initialValues={emptyFormValues()}
            onSubmit={submit}
            onCancel={() => navigate(backTo)}
            pending={mutation.isPending}
            serverError={mutation.error}
            submitLabel="Registrar elemento"
            pendingLabel="Registrando…"
          />
        )}
      </section>
    </>
  );
}
