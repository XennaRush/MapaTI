import { useRouteError } from 'react-router';

import { ErrorState, Skeleton } from '../../components/common/ViewStates.jsx';
import common from '../../components/common/common.module.css';
import styles from './routeStates.module.css';

/**
 * Estados de las rutas de carga diferida (/relationships, /incidents…).
 *
 * RouteLoading se muestra dentro del layout (barra lateral y superior
 * visibles) mientras se descarga el fragmento de la sección en la primera
 * carga de la página. En una navegación interna, el router conserva la
 * página anterior y AppLayout muestra su indicador de navegación.
 */
export function RouteLoading() {
  return (
    <div className={styles.loading} aria-busy="true">
      <p className={styles.loadingText} role="status">Cargando la sección…</p>
      <Skeleton width="min(320px, 60%)" height={28} />
      <Skeleton width="min(560px, 90%)" height={14} />
      <div className={`${common.card} ${styles.loadingCard}`}>
        <Skeleton height={14} />
        <Skeleton width="85%" height={14} />
        <Skeleton width="70%" height={14} />
      </div>
    </div>
  );
}

const MODULE_LOAD_ERROR = /dynamically imported module|Importing a module script failed|error loading dynamically|Unable to preload/i;

/**
 * El navegador no pudo descargar o evaluar el fragmento de la ruta (mensajes
 * de Chrome, Firefox y Safari, y el de precarga de Vite). Se revisa también
 * la cadena `cause`, por si el error llega envuelto.
 */
function isModuleLoadError(error) {
  for (let e = error, depth = 0; e && depth < 5; e = e.cause, depth += 1) {
    if (typeof e.message === 'string' && MODULE_LOAD_ERROR.test(e.message)) return true;
  }
  return false;
}

/**
 * Error de una ruta de carga diferida (fallo al descargar su código o error
 * inesperado al mostrarla). Se muestra dentro del layout, sin el texto
 * interno del error. «Reintentar» recarga la página: un fragmento que no se
 * pudo descargar (red, o una versión nueva publicada) se vuelve a pedir.
 */
export function RouteErrorPage() {
  const error = useRouteError();
  const message = isModuleLoadError(error)
    ? 'No se pudo descargar el código de esta sección. Comprueba la conexión y vuelve a intentarlo; si se ha publicado una versión nueva de MapaTI, recargar la página la obtiene.'
    : 'Se produjo un error inesperado al mostrar esta sección. Recarga la página para volver a intentarlo.';
  return (
    <section className={common.card}>
      <ErrorState title="No se pudo cargar esta sección" error={{ message }} onRetry={() => window.location.reload()} />
    </section>
  );
}
