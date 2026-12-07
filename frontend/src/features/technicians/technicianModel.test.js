import { describe, expect, it } from 'vitest';

// Fuente de verdad: la validación real del backend (solo en pruebas).
import {
  validateCreateTechnicianInput,
  validateListTechniciansQuery,
  validateUpdateTechnicianInput,
} from '../../../../backend/src/validation/technician.validation.js';
import {
  buildCreatePayload,
  buildUpdatePayload,
  failureResult,
  hasTechnicianChanges,
  isValidEmail,
  PROVISIONAL_DETAIL,
  readTechnicianListState,
  REFRESHED_DETAIL,
  toTechnicianSearchParams,
  updateTechnicianListState,
  validateTechnicianValues,
  valuesFromTechnician,
} from './technicianModel.js';

const ANA = { id: '7e000000-0000-4000-8000-000000000001', name: 'Ana', specialty: 'Redes', email: 'ana@example.com', active: true };
const values = (overrides) => ({ ...valuesFromTechnician(ANA), ...overrides });
const backendAcceptsEmail = (email) => {
  try {
    validateCreateTechnicianInput({ name: 'x', email });
    return true;
  } catch {
    return false;
  }
};

describe('validación previa (mismas reglas que el backend)', () => {
  it('el formato de email coincide con el del backend', () => {
    const samples = ['ana@example.com', ' Ana@Example.COM ', 'a.b+c@sub.dominio.es', 'no', 'a@b', 'a@b.', 'a@.b.co', 'a b@c.co', 'a@@b.co',
      'a@b..co', '@b.co', `${'a'.repeat(244)}@example.com`, `${'a'.repeat(250)}@example.com`, 'ñandú@correo.es'];
    for (const email of samples) {
      expect(isValidEmail(email), email).toBe(backendAcceptsEmail(email));
    }
  });

  it('nombre obligatorio; email opcional pero válido; sin longitudes inventadas', () => {
    expect(validateTechnicianValues(values({ name: '  ' }))).toEqual({ name: 'El nombre es obligatorio.' });
    expect(validateTechnicianValues(values({ email: 'no' }))).toHaveProperty('email');
    expect(validateTechnicianValues(values({ email: '' }))).toEqual({});
    expect(validateTechnicianValues(values({ name: 'x'.repeat(5000), specialty: 'y'.repeat(5000) }))).toEqual({});
  });
});

describe('cuerpos de alta y edición (aceptados por la validación real)', () => {
  it('alta: recorte, email en minúsculas, opcionales vacíos omitidos; nunca id ni active', () => {
    const full = buildCreatePayload({ name: ' Ana ', specialty: ' Redes ', email: ' Ana@Example.COM ' });
    expect(full).toEqual({ name: 'Ana', specialty: 'Redes', email: 'ana@example.com' });
    expect(validateCreateTechnicianInput(full)).toEqual({ name: 'Ana', optional: { specialty: 'Redes', email: 'ana@example.com' } });
    const minimal = buildCreatePayload({ name: 'Beto', specialty: ' ', email: '' });
    expect(minimal).toEqual({ name: 'Beto' });
    expect(validateCreateTechnicianInput(minimal)).toEqual({ name: 'Beto', optional: {} });
  });

  it('edición: solo los campos cambiados, uno a uno y combinados', () => {
    for (const [change, expected] of [
      [{ name: 'Ana Pérez' }, { name: 'Ana Pérez' }],
      [{ specialty: 'Bases de datos' }, { specialty: 'Bases de datos' }],
      [{ email: 'ana.p@example.com' }, { email: 'ana.p@example.com' }],
      [{ name: 'B', specialty: 'C', email: 'D@E.CO' }, { name: 'B', specialty: 'C', email: 'd@e.co' }],
    ]) {
      const payload = buildUpdatePayload(ANA, values(change));
      expect(payload).toEqual(expected);
      expect(validateUpdateTechnicianInput(payload)).toEqual(expected);
    }
  });

  it('edición: vaciar specialty o email envía null (eliminar), aceptado por el backend', () => {
    const payload = buildUpdatePayload(ANA, values({ specialty: '  ', email: '' }));
    expect(payload).toEqual({ specialty: null, email: null });
    expect(validateUpdateTechnicianInput(payload)).toEqual({ specialty: null, email: null });
  });

  it('cambiar solo mayúsculas o espacios del email no es un cambio; sin cambios: {} (no se envía)', () => {
    expect(buildUpdatePayload(ANA, values({ email: '  ANA@example.com ', name: ' Ana ' }))).toEqual({});
    expect(hasTechnicianChanges(valuesFromTechnician(ANA), values({ email: 'ANA@EXAMPLE.COM' }))).toBe(false);
    expect(hasTechnicianChanges(valuesFromTechnician(ANA), values({ specialty: '' }))).toBe(true);
    expect(() => validateUpdateTechnicianInput({})).toThrow();
  });
});

describe('listado <-> URL', () => {
  const read = (qs) => readTechnicianListState(new URLSearchParams(qs));

  it('predeterminados y ida y vuelta', () => {
    expect(read('')).toEqual({ page: 1, limit: 20, active: null, search: null, sortOrder: 'asc' });
    const state = read('search=ana&active=false&sortOrder=desc&limit=50&page=3');
    expect(state).toEqual({ page: 3, limit: 50, active: false, search: 'ana', sortOrder: 'desc' });
    expect(toTechnicianSearchParams(state).toString()).toBe('search=ana&active=false&sortOrder=desc&limit=50&page=3');
    expect(toTechnicianSearchParams(read('')).toString()).toBe('');
  });

  it('valores no admitidos o repetidos se descartan; el estado siempre lo acepta el backend', () => {
    for (const qs of ['active=yes', 'active=true&active=false', 'limit=101', 'limit=0', 'page=-1', 'page=1.5', 'sortOrder=up',
      'sortBy=email', 'email=a@b.co', `search=${'x'.repeat(150)}`, 'search=%20%20']) {
      const state = read(qs);
      const params = { page: String(state.page), limit: String(state.limit), sortBy: 'name', sortOrder: state.sortOrder };
      if (state.active !== null) params.active = String(state.active);
      if (state.search) params.search = state.search;
      expect(() => validateListTechniciansQuery(params), qs).not.toThrow();
    }
    expect(read('active=yes').active).toBeNull();
    expect(read('sortBy=email').sortOrder).toBe('asc');
  });

  it('cambiar un filtro vuelve a la página 1; cambiar de página la conserva', () => {
    const state = read('page=4&active=true');
    expect(updateTechnicianListState(state, { search: 'x' }).page).toBe(1);
    expect(updateTechnicianListState(state, { page: 5 })).toMatchObject({ page: 5, active: true });
  });
});

describe('failureResult', () => {
  it('sin respuesta: no confirmado y provisional; 404/409: mensaje y relectura; otros: solo el mensaje', () => {
    const texts = { failed: 'Falló', unconfirmed: 'Sin confirmar' };
    expect(failureResult({ ambiguous: true, message: 'm' }, texts)).toEqual({ tone: 'warning', assertive: true, title: 'Sin confirmar', message: 'm', details: [PROVISIONAL_DETAIL] });
    expect(failureResult({ status: 409, message: 'ya inactivo' }, texts)).toEqual({ tone: 'danger', title: 'Falló', message: 'ya inactivo', details: [REFRESHED_DETAIL] });
    expect(failureResult({ status: 503, message: 'cola' }, texts).details).toEqual([]);
  });
});
