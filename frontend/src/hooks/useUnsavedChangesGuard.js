import { useCallback, useEffect, useRef } from 'react';
import { useBlocker } from 'react-router';

/**
 * Protección ante la pérdida de cambios sin guardar.
 *
 * - Navegación dentro de la aplicación (enlaces, menú, botón atrás): se bloquea
 *   con useBlocker y quien usa el hook muestra una confirmación con
 *   blocker.proceed() / blocker.reset().
 * - Cerrar o recargar la pestaña: aviso nativo del navegador (beforeunload).
 *
 * allowNextNavigation() desactiva el bloqueo para una salida ya confirmada
 * (p. ej. «Cancelar» tras aceptar descartar los cambios).
 *
 * @param {boolean} when ¿Hay cambios sin guardar?
 */
export function useUnsavedChangesGuard(when) {
  const bypass = useRef(false);

  const shouldBlock = useCallback(
    ({ currentLocation, nextLocation }) => when && !bypass.current
      && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search),
    [when],
  );
  const blocker = useBlocker(shouldBlock);

  // Si los cambios desaparecen (guardado, descarte) con una navegación pendiente, se libera.
  useEffect(() => {
    if (blocker.state === 'blocked' && !when) blocker.reset();
  }, [blocker, when]);

  useEffect(() => {
    if (!when) return undefined;
    const onBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [when]);

  const allowNextNavigation = useCallback(() => {
    bypass.current = true;
  }, []);

  return { blocker, allowNextNavigation };
}
