import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { REFRESHED_DETAIL, UNCONFIRMED_DETAIL } from './relationshipTypes.jsx';

/**
 * Estado de las operaciones de un tipo de relación sobre el elemento actual:
 * diálogo de alta, confirmación de baja y resultado para mostrar con <Notice>.
 *
 * - Una sola operación a la vez: bloqueo síncrono (`lock`) además del estado
 *   de las mutaciones, para que un doble clic no envíe dos peticiones.
 * - Alta: el diálogo se cierra solo con éxito o con resultado incierto. Ante
 *   un rechazo (400, 404, 409, 503, 500…) sigue abierto con el mensaje del
 *   backend para que el usuario elija otro elemento o cancele.
 * - Escritura ambigua (sin respuesta): no se afirma ni el éxito ni el fallo.
 *   Las mutaciones ya invalidaron los listados; la relectura es un GET que no
 *   espera a la cola de escritura del backend, así que se presenta como
 *   provisional (UNCONFIRMED_DETAIL).
 * - Foco tras una baja ambigua (`focusRefs`: { headingRef, sectionRef }): el
 *   diálogo devuelve el foco al botón de la fila. Cuando termina la relectura
 *   del listado (la que lanzó la mutación; no se pide otra ni se usa un
 *   temporizador), si la relación ya no aparece y el foco sigue en ese botón
 *   o se perdió al retirarse la fila, pasa al encabezado de la sección. Si la
 *   relación sigue, o el usuario movió el foco a otro control, no se toca.
 *   Solo se gestiona el foco: el resultado sigue presentándose como no
 *   confirmado, porque la ausencia no prueba que esta petición se aplicara.
 */
export function useRelationshipManager(config, current, { headingRef, sectionRef } = {}) {
  const queryClient = useQueryClient();
  const create = config.useCreate();
  const remove = config.useDelete();
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState(null);
  const [addError, setAddError] = useState(null);
  const [removing, setRemoving] = useState(null);
  // La baja retira la fila (éxito, o 404: la relación ya no existía): el foco no puede volver a su botón.
  const [rowRemoved, setRowRemoved] = useState(false);
  const [result, setResult] = useState(null);
  // Baja ambigua pendiente de relectura: { id, reread: Promise }.
  const [reconcile, setReconcile] = useState(null);
  const lock = useRef(false);
  const busy = create.isPending || remove.isPending;

  const openAdd = () => {
    if (lock.current || busy) return;
    create.reset();
    setSelected(null);
    setAddError(null);
    setResult(null);
    setReconcile(null);
    setAdding(true);
  };

  const closeAdd = () => {
    if (lock.current) return;
    setAdding(false);
    setSelected(null);
    setAddError(null);
  };

  const select = (element) => {
    setSelected(element);
    setAddError(null);
  };

  const submitAdd = async () => {
    // Comprobaciones previas: selección presente, distinta del actual y sin otra petición en curso.
    if (lock.current || !selected || selected.id === current.id) return;
    lock.current = true;
    const other = selected;
    setAddError(null);
    try {
      await create.mutateAsync(config.vars(current, other));
      setAdding(false);
      setSelected(null);
      setResult({ tone: 'success', title: config.add.done(current, other) });
    } catch (error) {
      if (error?.ambiguous) {
        setAdding(false);
        setSelected(null);
        setResult({ tone: 'warning', assertive: true, title: config.add.unconfirmed, message: error.message, details: [UNCONFIRMED_DETAIL] });
      } else {
        setAddError(error);
      }
    } finally {
      lock.current = false;
    }
  };

  /**
   * Promesa de la relectura del listado que la mutación ya lanzó al invalidarlo.
   * Con cancelRefetch: false, refetchQueries se une a la petición en curso en
   * lugar de lanzar otra; si ya terminó, no se vuelve a pedir.
   */
  const rereadList = () => {
    const key = config.listKey(current.id);
    if (queryClient.getQueryState(key)?.fetchStatus !== 'fetching') return Promise.resolve();
    return queryClient.refetchQueries({ queryKey: key, exact: true }, { cancelRefetch: false });
  };

  useEffect(() => {
    // Se ejecuta tras el cierre del diálogo (mismo commit), después de que este devuelva el foco.
    if (!reconcile) return undefined;
    let active = true;
    reconcile.reread.then(() => {
      if (!active) return;
      setReconcile(null);
      const items = config.listItems(queryClient.getQueryData(config.listKey(current.id)));
      // Relectura fallida o relación todavía presente: el foco se queda donde está.
      if (!Array.isArray(items) || items.some((n) => n.id === reconcile.id)) return;
      const focused = document.activeElement;
      const untouched = !focused || focused === document.body
        || (sectionRef?.current?.contains(focused) && focused.dataset.relationshipId === reconcile.id);
      if (untouched) headingRef?.current?.focus();
    });
    return () => { active = false; };
  }, [reconcile]); // eslint-disable-line react-hooks/exhaustive-deps

  const startRemove = (neighbor) => {
    if (lock.current || busy) return;
    setResult(null);
    setRowRemoved(false);
    setReconcile(null);
    setRemoving(neighbor);
  };

  const cancelRemove = () => {
    if (!lock.current) setRemoving(null);
  };

  const confirmRemove = async () => {
    if (lock.current || !removing) return;
    lock.current = true;
    const other = removing;
    try {
      await remove.mutateAsync(config.vars(current, other));
      setRowRemoved(true);
      setResult({ tone: 'success', title: config.remove.done(current, other) });
    } catch (error) {
      if (error?.ambiguous) {
        setResult({ tone: 'warning', assertive: true, title: config.remove.unconfirmed, message: error.message, details: [UNCONFIRMED_DETAIL] });
        setReconcile({ id: other.id, reread: rereadList() });
      } else {
        if (error?.status === 404) setRowRemoved(true);
        setResult({
          tone: 'danger',
          title: config.remove.failed,
          message: error?.message,
          details: error?.status === 404 || error?.status === 409 ? [REFRESHED_DETAIL] : [],
        });
      }
    } finally {
      lock.current = false;
      setRemoving(null);
    }
  };

  return {
    busy,
    adding,
    selected,
    addError,
    addPending: create.isPending,
    openAdd,
    closeAdd,
    select,
    submitAdd,
    removing,
    removePending: remove.isPending,
    rowRemoved,
    pendingRemoveId: remove.isPending ? removing?.id ?? null : null,
    startRemove,
    cancelRemove,
    confirmRemove,
    result,
    clearResult: () => setResult(null),
  };
}
