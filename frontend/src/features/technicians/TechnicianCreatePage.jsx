import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';

import { Icon } from '../../components/common/Icon.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import { PageHeader } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import styles from '../elements/elements.module.css';
import { TechnicianForm } from './TechnicianForm.jsx';
import { buildCreatePayload, emptyTechnicianValues } from './technicianModel.js';
import { useCreateTechnician } from './useTechnicians.js';

/**
 * Registro de un técnico: POST /api/technicians. El backend genera el UUID y
 * lo registra activo. Si no hay respuesta, el resultado no se confirma ni se
 * repite: se ofrece buscarlo en el listado (repetir podría duplicarlo).
 */
export function TechnicianCreatePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const fromSearch = typeof location.state?.fromSearch === 'string' ? location.state.fromSearch : '';
  const backTo = `/technicians${fromSearch}`;
  const mutation = useCreateTechnician();
  const [created, setCreated] = useState(null);
  const [formKey, setFormKey] = useState(0);
  const [lastName, setLastName] = useState('');

  const submit = async (values) => {
    const payload = buildCreatePayload(values);
    setLastName(payload.name);
    setCreated(await mutation.mutateAsync(payload));
  };

  const registerAnother = () => {
    mutation.reset();
    setCreated(null);
    setFormKey((k) => k + 1);
  };

  const searchLink = `/technicians?${new URLSearchParams({ search: [...lastName].slice(0, 100).join('') })}`;

  return (
    <>
      <Link to={backTo} className={styles.backLink}>
        <Icon name="arrowLeft" size={16} />
        Volver a técnicos
      </Link>
      <PageHeader
        title="Registrar técnico"
        description="Alta de una persona responsable de atender incidentes. Después podrás asignarle incidentes desde el detalle de cada incidente."
      />
      <section className={`${common.card} ${styles.formCard}`} aria-label={created ? 'Técnico registrado' : 'Formulario de registro'}>
        {created ? (
          <div className={styles.created}>
            <Notice tone="success" title={`«${created.name}» se ha registrado.`}>
              Estado activo · identificador <code>{created.id}</code>
            </Notice>
            <div className={styles.createdActions}>
              <Link to={`/technicians/${created.id}`} state={{ fromSearch }} className={`${common.button} ${common.buttonPrimary}`}>
                Ver detalle
              </Link>
              <button type="button" className={common.button} onClick={registerAnother}>Registrar otro</button>
              <Link to={backTo} className={common.button}>Ir al listado</Link>
            </div>
          </div>
        ) : (
          <>
            <TechnicianForm
              key={formKey}
              mode="create"
              initialValues={emptyTechnicianValues()}
              onSubmit={submit}
              onCancel={() => navigate(backTo)}
              pending={mutation.isPending}
              serverError={mutation.error}
              submitLabel="Registrar técnico"
              pendingLabel="Registrando…"
            />
            {mutation.error?.ambiguous && lastName && (
              <p className={styles.createdActions}>
                <Link to={searchLink} className={common.button}>Buscar «{lastName}» en el listado</Link>
              </p>
            )}
          </>
        )}
      </section>
    </>
  );
}
