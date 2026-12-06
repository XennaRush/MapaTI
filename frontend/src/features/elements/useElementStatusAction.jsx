import { useRef, useState } from 'react';

import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { useChangeElementStatus } from './useElements.js';

/**
 * Desactivar / reactivar un elemento, compartido por el inventario y el detalle.
 *
 * - Desactivar pide confirmación; reactivar se ejecuta directamente.
 * - Una sola operación a la vez: mientras hay una en curso, `pendingId` la
 *   identifica y `start` no hace nada (bloqueo síncrono además del estado).
 * - `result` describe el resultado para mostrarlo con <Notice>: éxito con las
 *   advertencias del backend (PENDING_INCIDENTS, RETAINED_RELATIONSHIPS) o
 *   error con su mensaje. En un 409 (estado ya cambiado) los datos se vuelven
 *   a leer del backend (useChangeElementStatus) y se indica al usuario.
 * - Escritura ambigua (sin respuesta): NO es un fallo confirmado. La relectura
 *   es un GET que no espera a la cola de escritura del backend, así que puede
 *   llegar antes de que termine la operación original: el resultado se presenta
 *   como no confirmado y el estado leído, como provisional.
 *
 * @returns {{ start: (element) => void, dialog: JSX.Element, pendingId: string|null,
 *             result: null | { tone: string, title: string, message?: string, details: string[], assertive?: boolean },
 *             clearResult: () => void }}
 */
export function useElementStatusAction() {
  const mutation = useChangeElementStatus();
  const [confirming, setConfirming] = useState(null);
  const [result, setResult] = useState(null);
  const lock = useRef(false);

  const run = async (element, action) => {
    if (lock.current) return;
    lock.current = true;
    setResult(null);
    try {
      const { element: updated, warnings } = await mutation.mutateAsync({ id: element.id, action });
      setResult({
        tone: warnings.length > 0 ? 'warning' : 'success',
        title: action === 'deactivate' ? `«${updated.name}» se ha desactivado.` : `«${updated.name}» se ha reactivado.`,
        details: warnings.map((w) => w.message),
      });
    } catch (error) {
      if (error?.ambiguous) {
        setResult({
          tone: 'warning',
          assertive: true,
          title: action === 'deactivate'
            ? `No se pudo confirmar la desactivación de «${element.name}».`
            : `No se pudo confirmar la reactivación de «${element.name}».`,
          message: error.message,
          details: ['El estado mostrado se ha vuelto a consultar, pero puede no reflejar todavía esta operación si el backend sigue procesándola. Compruébalo de nuevo en unos instantes antes de repetirla.'],
        });
        return;
      }
      setResult({
        tone: 'danger',
        title: action === 'deactivate' ? `No se pudo desactivar «${element.name}».` : `No se pudo reactivar «${element.name}».`,
        message: error?.message,
        details: error?.status === 409 || error?.status === 404 ? ['Se ha vuelto a consultar el estado actual del elemento.'] : [],
      });
    } finally {
      lock.current = false;
      setConfirming(null);
    }
  };

  const start = (element) => {
    if (lock.current || mutation.isPending) return;
    if (element.status === 'active') setConfirming(element);
    else run(element, 'reactivate');
  };

  const dialog = (
    <ConfirmDialog
      open={confirming !== null}
      title="¿Desactivar el elemento?"
      confirmLabel="Desactivar"
      pendingLabel="Desactivando…"
      pending={mutation.isPending}
      onCancel={() => setConfirming(null)}
      onConfirm={() => run(confirming, 'deactivate')}
    >
      <p>
        <strong>{confirming?.name}</strong> pasará a estado inactivo. Es una baja lógica: no se elimina y
        conserva sus relaciones e incidentes. Podrás reactivarlo más adelante.
      </p>
      <p>Los elementos inactivos no participan en el análisis de impacto.</p>
    </ConfirmDialog>
  );

  return {
    start,
    dialog,
    pendingId: mutation.isPending ? mutation.variables?.id ?? null : null,
    result,
    clearResult: () => setResult(null),
  };
}
