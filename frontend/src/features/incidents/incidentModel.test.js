import { describe, expect, it } from 'vitest';

// Autoridad: validación y reglas del backend (solo se leen en esta prueba).
import { INCIDENT_TRANSITIONS } from '../../../../backend/src/services/incident.service.js';
import {
  validateCreateIncidentInput,
  validateListIncidentsQuery,
  validateUpdateIncidentInput,
} from '../../../../backend/src/validation/incident.validation.js';
import { INCIDENT_STATUSES } from '../../services/api/contracts.js';
import {
  buildCreatePayload,
  buildUpdatePayload,
  canChangeAssignment,
  canDelete,
  canEdit,
  failureResult,
  hasIncidentChanges,
  nextTransition,
  readIncidentListState,
  toIncidentSearchParams,
  updateIncidentListState,
  validateIncidentValues,
  valuesFromIncident,
} from './incidentModel.js';

const EL = '11111111-1111-4111-8111-111111111111';
const incident = { id: 'x', title: 'Caída', description: 'Detalle', severity: 'high', status: 'open' };

describe('ciclo de vida', () => {
  it('una sola transición por estado, la misma que el backend; closed no tiene ninguna (sin reapertura)', () => {
    for (const status of INCIDENT_STATUSES) {
      const backend = Object.entries(INCIDENT_TRANSITIONS).filter(([, rule]) => rule.from === status);
      const next = nextTransition(status);
      if (backend.length === 0) {
        expect(next).toBeNull();
      } else {
        expect(backend).toHaveLength(1);
        expect(next).toMatchObject({ action: backend[0][0], to: backend[0][1].to });
      }
    }
    expect(nextTransition('closed')).toBeNull();
    expect(nextTransition('desconocido')).toBeNull();
  });

  it('edición y asignación solo en open e in_progress; eliminación solo en open', () => {
    expect(INCIDENT_STATUSES.filter(canEdit)).toEqual(['open', 'in_progress']);
    expect(INCIDENT_STATUSES.filter(canChangeAssignment)).toEqual(['open', 'in_progress']);
    expect(INCIDENT_STATUSES.filter(canDelete)).toEqual(['open']);
  });
});

describe('formulario', () => {
  it('validación previa: título y gravedad obligatorios, gravedad del catálogo', () => {
    expect(validateIncidentValues({ title: '  ', severity: '', description: '' })).toEqual({ title: 'El título es obligatorio.', severity: 'Selecciona la gravedad.' });
    expect(validateIncidentValues({ title: 'x', severity: 'urgent', description: '' })).toEqual({ severity: 'Selecciona una gravedad de la lista.' });
    expect(validateIncidentValues({ title: 'x', severity: 'low', description: '' })).toEqual({});
  });

  it('alta: cuerpo normalizado, sin opcionales vacíos ni campos del servidor, aceptado por el backend', () => {
    const minimal = buildCreatePayload({ title: '  Caída ', severity: 'critical', description: '   ' }, EL);
    expect(minimal).toEqual({ title: 'Caída', severity: 'critical', elementId: EL });
    const full = buildCreatePayload({ title: 'Caída', severity: 'low', description: ' Detalle ' }, EL);
    expect(full).toEqual({ title: 'Caída', severity: 'low', elementId: EL, description: 'Detalle' });
    for (const body of [minimal, full]) {
      const accepted = validateCreateIncidentInput(body);
      expect(accepted).toMatchObject({ title: body.title, severity: body.severity, elementId: EL });
    }
  });

  it('edición: solo los campos cambiados; description vaciada → null; nunca status, fechas ni elemento', () => {
    const base = valuesFromIncident(incident);
    expect(buildUpdatePayload(incident, { ...base, title: ' Caída total ' })).toEqual({ title: 'Caída total' });
    expect(buildUpdatePayload(incident, { ...base, description: '  ' })).toEqual({ description: null });
    expect(buildUpdatePayload(incident, { ...base, severity: 'critical' })).toEqual({ severity: 'critical' });
    expect(buildUpdatePayload(incident, { ...base, title: 'Caída ' })).toEqual({});
    for (const changes of [{ title: 'Caída total' }, { description: null }, { severity: 'critical' }, { title: 'a', description: 'b', severity: 'low' }]) {
      expect(() => validateUpdateIncidentInput(changes)).not.toThrow();
    }
    // El backend rechaza {}: por eso la interfaz no envía nada si no hay cambios.
    expect(() => validateUpdateIncidentInput({})).toThrow();
  });

  it('cambios reales tras normalizar', () => {
    const base = valuesFromIncident(incident);
    expect(hasIncidentChanges(base, { ...base, title: ' Caída ' })).toBe(false);
    expect(hasIncidentChanges(base, { ...base, description: '' })).toBe(true);
    expect(valuesFromIncident({ ...incident, description: undefined }).description).toBe('');
  });
});

describe('estado del inventario en la URL', () => {
  it('predeterminados del backend y URL corta', () => {
    const state = readIncidentListState(new URLSearchParams(''));
    expect(state).toEqual({ page: 1, limit: 20, status: null, severity: null, elementId: null, search: null, sortBy: 'reportedAt', sortOrder: 'desc' });
    expect(toIncidentSearchParams(state).toString()).toBe('');
  });

  it('valores no admitidos o repetidos se descartan; elementId en minúsculas', () => {
    const state = readIncidentListState(new URLSearchParams(`page=0&limit=500&status=OPEN&severity=urgent&sortBy=id&sortOrder=up&elementId=no-uuid&search=${'x'.repeat(150)}`));
    expect(state).toMatchObject({ page: 1, limit: 20, status: null, severity: null, sortBy: 'reportedAt', sortOrder: 'desc', elementId: null });
    expect(state.search).toHaveLength(100);
    expect(readIncidentListState(new URLSearchParams('status=open&status=closed')).status).toBeNull();
    expect(readIncidentListState(new URLSearchParams(`elementId=${EL.toUpperCase()}`)).elementId).toBe(EL);
  });

  it('todo estado que la interfaz produce es aceptado por la validación del backend', () => {
    const samples = ['', 'page=3&limit=50', `status=in_progress&severity=critical&elementId=${EL}&sortBy=title&sortOrder=desc`,
      `search=${'x'.repeat(150)}`, 'page=0&limit=500&status=x&sortBy=id&sortOrder=up', 'page=9007199254740991&limit=100'];
    for (const s of samples) {
      const state = readIncidentListState(new URLSearchParams(s));
      const query = Object.fromEntries(Object.entries(state).filter(([, v]) => v !== null).map(([k, v]) => [k, String(v)]));
      expect(() => validateListIncidentsQuery(query), s).not.toThrow();
    }
  });

  it('cambiar filtro u orden vuelve a la página 1; el campo de orden trae su sentido predeterminado', () => {
    const state = readIncidentListState(new URLSearchParams('page=3&sortBy=title'));
    expect(updateIncidentListState(state, { status: 'open' })).toMatchObject({ page: 1, status: 'open' });
    expect(updateIncidentListState(state, { sortBy: 'severity' })).toMatchObject({ page: 1, sortBy: 'severity', sortOrder: 'desc' });
    expect(updateIncidentListState(state, { page: 4 })).toMatchObject({ page: 4 });
  });
});

describe('resultado de una operación fallida', () => {
  const texts = { failed: 'No se pudo', unconfirmed: 'No se pudo confirmar' };
  it('ambigua: aviso no confirmado con lectura provisional, nunca error', () => {
    expect(failureResult({ ambiguous: true, message: 'sin respuesta' }, texts)).toMatchObject({ tone: 'warning', assertive: true, title: 'No se pudo confirmar' });
  });
  it('404/409: error con la indicación de relectura; otros: error con su mensaje', () => {
    expect(failureResult({ status: 409, message: 'm' }, texts)).toMatchObject({ tone: 'danger', title: 'No se pudo', details: ['Se ha vuelto a consultar el estado actual del incidente.'] });
    expect(failureResult({ status: 500, message: 'm' }, texts)).toMatchObject({ tone: 'danger', details: [] });
  });
});
