import { Link } from 'react-router';

import { moduleByKey } from '../../app/modules.js';
import { Icon } from '../../components/common/Icon.jsx';
import { Badge } from '../../components/common/StatusBadge.jsx';
import { PageHeader } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';

/**
 * Página de un módulo cuya interfaz aún no existe. Solo informa: no muestra
 * datos, controles ni acciones que aparenten una funcionalidad disponible.
 */
export function ModulePlaceholderPage({ moduleKey }) {
  const module = moduleByKey(moduleKey);
  return (
    <>
      <PageHeader title={module.label} description={module.summary} actions={<Badge tone="neutral">En desarrollo</Badge>} />
      <section className={common.card}>
        <div className={common.stateBox}>
          <span className={common.stateIcon}><Icon name={module.icon} size={22} /></span>
          <p className={common.stateTitle}>La interfaz de este módulo todavía no está disponible</p>
          <p>
            El backend ya implementa esta funcionalidad (documentación en <code>{module.apiDoc}</code>).
            La interfaz se incorporará en una próxima etapa del frontend.
          </p>
          <div className={common.stateActions}>
            <Link to="/elements" className={common.button}>Ir a Elementos</Link>
          </div>
        </div>
      </section>
    </>
  );
}

export function NotFoundPage() {
  return (
    <section className={common.card}>
      <div className={common.stateBox}>
        <span className={common.stateIcon}><Icon name="alert" size={22} /></span>
        <p className={common.stateTitle}>Página no encontrada</p>
        <p>La dirección no corresponde a ninguna sección de MapaTI.</p>
        <div className={common.stateActions}>
          <Link to="/" className={common.button}>Ir al panel</Link>
        </div>
      </div>
    </section>
  );
}
