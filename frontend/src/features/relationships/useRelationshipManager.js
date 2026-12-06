import { useRef, useState } from 'react';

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
 */
export function useRelationshipManager(config, current) {
  const create = config.useCreate();
  const remove = config.useDelete();
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState(null);
  const [addError, setAddError] = useState(null);
  const [removing, setRemoving] = useState(null);
  // La baja retira la fila (éxito, o 404: la relación ya no existía): el foco no puede volver a su botón.
  const [rowRemoved, setRowRemoved] = useState(false);
  const [result, setResult] = useState(null);
  const lock = useRef(false);
  const busy = create.isPending || remove.isPending;

  const openAdd = () => {
    if (lock.current || busy) return;
    create.reset();
    setSelected(null);
    setAddError(null);
    setResult(null);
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

  const startRemove = (neighbor) => {
    if (lock.current || busy) return;
    setResult(null);
    setRowRemoved(false);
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
