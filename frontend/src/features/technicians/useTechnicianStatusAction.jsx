import { useRef, useState } from 'react';

import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { failureResult } from './technicianModel.js';
import { useChangeTechnicianActive } from './useTechnicians.js';

/**
 * Desactivar / reactivar un técnico, compartido por el listado y el detalle
 * (mismo patrón que Elements):
 * - Desactivar pide confirmación y explica que sus asignaciones se conservan.
 *   Reactivar se ejecuta directamente (convención de Elements).
 * - Una sola operación a la vez (bloqueo síncrono además del estado).
 * - 409 (ya estaba en ese estado) o 404: mensaje del backend y relectura.
 * - Sin respuesta: «no se pudo confirmar», relectura provisional, sin reintento.
 */
export function useTechnicianStatusAction() {
  const mutation = useChangeTechnicianActive();
  const [confirming, setConfirming] = useState(null);
  const [result, setResult] = useState(null);
  const lock = useRef(false);

  const run = async (technician, action) => {
    if (lock.current) return;
    lock.current = true;
    setResult(null);
    try {
      const updated = await mutation.mutateAsync({ id: technician.id, action });
      setResult(action === 'deactivate'
        ? {
          tone: 'success',
          title: `«${updated.name}» se ha desactivado.`,
          details: ['Conserva sus asignaciones actuales, pero ya no aparece al asignar técnicos a incidentes.'],
        }
        : {
          tone: 'success',
          title: `«${updated.name}» se ha reactivado.`,
          details: ['Vuelve a estar disponible para nuevas asignaciones en incidentes abiertos o en curso.'],
        });
    } catch (error) {
      setResult(failureResult(error, action === 'deactivate'
        ? { failed: `No se pudo desactivar a «${technician.name}».`, unconfirmed: `No se pudo confirmar la desactivación de «${technician.name}».` }
        : { failed: `No se pudo reactivar a «${technician.name}».`, unconfirmed: `No se pudo confirmar la reactivación de «${technician.name}».` }));
    } finally {
      lock.current = false;
      setConfirming(null);
    }
  };

  const start = (technician) => {
    if (lock.current || mutation.isPending) return;
    if (technician.active) setConfirming(technician);
    else run(technician, 'reactivate');
  };

  const dialog = (
    <ConfirmDialog
      open={confirming !== null}
      title="¿Desactivar el técnico?"
      confirmLabel="Desactivar"
      pendingLabel="Desactivando…"
      pending={mutation.isPending}
      onCancel={() => !lock.current && setConfirming(null)}
      onConfirm={() => run(confirming, 'deactivate')}
    >
      <p>
        <strong>{confirming?.name}</strong> pasará a estado inactivo. Es una baja lógica: no se elimina y podrás
        reactivarlo más adelante.
      </p>
      <ul>
        <li>Sus asignaciones actuales a incidentes <strong>se conservan</strong> y siguen visibles en cada incidente.</li>
        <li>Mientras esté inactivo no se le podrán asignar incidentes nuevos.</li>
      </ul>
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
