import { Link, useNavigate, useSearchParams } from 'react-router';

import { ErrorState, PageHeader, Skeleton } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import { useElement } from '../elements/useElements.js';
import { GraphExplorer } from './GraphExplorer.jsx';
import { RootPicker } from './RootPicker.jsx';
import styles from './graph.module.css';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /relationships: explorador gráfico de la infraestructura.
 * - Sin `rootId`: selector del elemento raíz.
 * - `?rootId=<uuid>`: se recupera el elemento (GET /api/elements/:id) y el
 *   mapa empieza solo con él. El enlace se puede compartir.
 * - `rootId` mal formado o inexistente: error y opción de elegir otro.
 */
export function GraphExplorerPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const rawRootId = params.get('rootId');

  const pick = (element) => navigate(`/relationships?rootId=${encodeURIComponent(element.id)}`);

  return (
    <>
      <PageHeader
        title="Relaciones"
        description="Mapa de dependencias (DEPENDS_ON) y conexiones (CONNECTED_TO) entre elementos, explorado paso a paso desde un elemento raíz. Solo consulta: las relaciones se gestionan en el detalle de cada elemento."
        actions={rawRootId !== null && <Link to="/relationships" className={common.button}>Cambiar elemento raíz</Link>}
      />
      {rawRootId === null && <RootPicker onPick={pick} />}
      {rawRootId !== null && !UUID.test(rawRootId) && (
        <InvalidRoot title="Identificador no válido" message="El enlace no contiene un identificador de elemento válido." />
      )}
      {rawRootId !== null && UUID.test(rawRootId) && <RootLoader key={rawRootId.toLowerCase()} rootId={rawRootId.toLowerCase()} />}
    </>
  );
}

function RootLoader({ rootId }) {
  const query = useElement(rootId);
  if (query.isPending) {
    return (
      <section className={`${common.card} ${styles.loadingRoot}`} aria-busy="true" aria-label="Cargando el elemento raíz">
        <Skeleton width="35%" height={18} />
        <Skeleton width="60%" />
      </section>
    );
  }
  if (query.isError) {
    const notFound = query.error.status === 404;
    return (
      <InvalidRoot
        title={notFound ? 'Elemento no encontrado' : 'No se pudo cargar el elemento raíz'}
        error={query.error}
        onRetry={notFound || query.error.status === 400 ? undefined : () => query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  return <GraphExplorer key={query.data.id} root={query.data} />;
}

function InvalidRoot({ title, message, error, onRetry, retrying }) {
  return (
    <section className={common.card}>
      <ErrorState title={title} error={error ?? { message }} onRetry={onRetry} retrying={retrying} />
      <div className={styles.invalidActions}>
        <Link to="/relationships" className={`${common.button} ${common.buttonPrimary}`}>Elegir otro elemento</Link>
      </div>
    </section>
  );
}
