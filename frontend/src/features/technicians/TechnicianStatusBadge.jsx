import { Badge } from '../../components/common/StatusBadge.jsx';
import { activeLabel } from './technicianModel.js';

/**
 * Estado administrativo del técnico (`active`): si admite asignaciones nuevas.
 * No indica disponibilidad operativa en tiempo real (turnos, carga de trabajo).
 */
export function TechnicianStatusBadge({ active }) {
  return <Badge tone={active ? 'success' : 'neutral'}>{activeLabel(active)}</Badge>;
}
