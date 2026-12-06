import { describe, expect, it } from 'vitest';

// Autoridad: la validación real del backend (solo se lee en esta prueba).
import { validateCreateElementInput, validateUpdateElementInput } from '../../../../backend/src/validation/element.validation.js';
import { element } from '../../test/utils.jsx';
import {
  buildCreatePayload,
  buildUpdatePayload,
  emptyFormValues,
  formValuesFromElement,
  hasFormChanges,
  validateFormValues,
} from './elementForm.js';

const values = (o = {}) => ({ ...emptyFormValues(), ...o });

describe('validateFormValues', () => {
  it('name y kind obligatorios', () => {
    expect(validateFormValues(values())).toEqual({ name: 'El nombre es obligatorio.', kind: 'Selecciona un tipo.' });
    expect(validateFormValues(values({ name: '   ', kind: 'server' }))).toEqual({ name: 'El nombre es obligatorio.' });
  });

  it('kind fuera del catálogo', () => {
    expect(validateFormValues(values({ name: 'A', kind: 'Server' }))).toEqual({ kind: 'Selecciona un tipo de la lista.' });
  });

  it('sin límites de longitud inventados: el backend no los define', () => {
    expect(validateFormValues(values({ name: 'x'.repeat(5000), kind: 'other', description: 'y'.repeat(20000) }))).toEqual({});
  });

  it('opcionales vacíos son válidos', () => {
    expect(validateFormValues(values({ name: 'A', kind: 'router' }))).toEqual({});
  });
});

describe('buildCreatePayload', () => {
  it('recorta y omite los opcionales vacíos', () => {
    expect(buildCreatePayload(values({ name: '  SRV-01 ', kind: 'server', description: '   ', location: ' Rack 3 ' })))
      .toEqual({ name: 'SRV-01', kind: 'server', location: 'Rack 3' });
  });

  it('nunca incluye id, status ni fechas', () => {
    const payload = buildCreatePayload(values({ name: 'A', kind: 'server', description: 'd', location: 'l' }));
    expect(Object.keys(payload).sort()).toEqual(['description', 'kind', 'location', 'name']);
  });
});

describe('buildUpdatePayload', () => {
  const saved = element({ name: 'SRV-01', kind: 'server', description: 'Web', location: 'Rack 3' });

  it('solo los campos que cambian', () => {
    expect(buildUpdatePayload(saved, { ...formValuesFromElement(saved), name: 'SRV-02' })).toEqual({ name: 'SRV-02' });
    expect(buildUpdatePayload(saved, { ...formValuesFromElement(saved), kind: 'database' })).toEqual({ kind: 'database' });
  });

  it('vaciar un opcional lo envía como null (el backend elimina la propiedad)', () => {
    expect(buildUpdatePayload(saved, { ...formValuesFromElement(saved), description: '  ', location: '' }))
      .toEqual({ description: null, location: null });
  });

  it('añadir un opcional que no existía', () => {
    const bare = element({ name: 'A' });
    expect(buildUpdatePayload(bare, { ...formValuesFromElement(bare), location: ' CPD ' })).toEqual({ location: 'CPD' });
  });

  it('cambios solo de espacios no cuentan', () => {
    expect(buildUpdatePayload(saved, { ...formValuesFromElement(saved), name: ' SRV-01  ', location: 'Rack 3 ' })).toEqual({});
  });
});

describe('hasFormChanges', () => {
  it('compara valores normalizados', () => {
    const base = formValuesFromElement(element({ description: 'x' }));
    expect(hasFormChanges(base, { ...base })).toBe(false);
    expect(hasFormChanges(base, { ...base, description: ' x ' })).toBe(false);
    expect(hasFormChanges(base, { ...base, description: '' })).toBe(true);
  });
});

describe('contrato: los cuerpos generados pasan la validación real del backend', () => {
  it('POST: todo formulario válido produce un cuerpo aceptado, con los mismos valores normalizados', () => {
    const samples = [
      values({ name: 'A', kind: 'server' }),
      values({ name: '  Núcleo  ', kind: 'access_point', description: ' d ', location: ' l ' }),
      values({ name: 'X', kind: 'other', description: '   ', location: '' }),
    ];
    for (const v of samples) {
      expect(validateFormValues(v)).toEqual({});
      const payload = buildCreatePayload(v);
      const accepted = validateCreateElementInput(payload);
      expect({ name: accepted.name, kind: accepted.kind, ...accepted.optional }).toEqual(payload);
    }
  });

  it('POST: lo que el formulario rechaza, el backend también lo rechaza', () => {
    for (const v of [values({ kind: 'server' }), values({ name: 'A' }), values({ name: '  ', kind: 'server' })]) {
      expect(Object.keys(validateFormValues(v)).length).toBeGreaterThan(0);
      expect(() => validateCreateElementInput({ name: v.name, kind: v.kind || undefined })).toThrow();
    }
  });

  it('PATCH: todo cambio generado es aceptado y equivale a lo que guardaría el backend', () => {
    const saved = element({ name: 'SRV-01', kind: 'server', description: 'Web', location: 'Rack 3' });
    const edits = [
      { name: ' SRV-02 ' },
      { kind: 'firewall' },
      { description: '' },
      { location: '  ', description: 'Nueva' },
      { name: 'B', kind: 'storage', description: 'd', location: 'l' },
    ];
    for (const e of edits) {
      const changes = buildUpdatePayload(saved, { ...formValuesFromElement(saved), ...e });
      expect(Object.keys(changes).length).toBeGreaterThan(0);
      expect(validateUpdateElementInput(changes)).toEqual(changes);
    }
  });
});
