import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  validateAssignTechnicianInput,
  validateCreateIncidentInput,
  validateElementIncidentsQuery,
  validateIncidentId,
  validateListIncidentsQuery,
  validateUpdateIncidentInput,
} from '../../src/validation/incident.validation.js';

const EL = '11111111-1111-4111-8111-111111111111';
const UPPER = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';

function rejects(fn, ...fragments) {
  assert.throws(fn, (error) => {
    assert.equal(error.name, 'ValidationError');
    assert.equal(error.status, 400);
    for (const fragment of fragments) assert.ok(error.message.includes(fragment), `${error.message} ⊅ ${fragment}`);
    return true;
  });
}

describe('catálogos de Incident (3.2)', () => {
  it('severity y status exactos del modelo', () => {
    assert.deepEqual(INCIDENT_SEVERITIES, ['low', 'medium', 'high', 'critical']);
    assert.deepEqual(INCIDENT_STATUSES, ['open', 'in_progress', 'resolved', 'closed']);
  });
});

describe('validateCreateIncidentInput', () => {
  const valid = { title: '  Falla de disco ', severity: 'critical', elementId: EL };

  it('normaliza title, elementId y omite description vacía', () => {
    assert.deepEqual(validateCreateIncidentInput(valid), {
      title: 'Falla de disco', severity: 'critical', elementId: EL, optional: {},
    });
    assert.equal(validateCreateIncidentInput({ ...valid, elementId: UPPER }).elementId, UPPER.toLowerCase());
    for (const description of [undefined, null, '', '   ']) {
      assert.deepEqual(validateCreateIncidentInput({ ...valid, description }).optional, {});
    }
    assert.deepEqual(validateCreateIncidentInput({ ...valid, description: ' sin acceso ' }).optional,
      { description: 'sin acceso' });
  });

  it('cuerpo que no es objeto', () => {
    for (const body of [undefined, null, [], 'x', 3]) {
      rejects(() => validateCreateIncidentInput(body), 'objeto JSON');
    }
  });

  it('obligatorios ausentes, acumulados', () => {
    rejects(() => validateCreateIncidentInput({}),
      'title es obligatorio', 'severity es obligatoria', 'elementId es obligatorio');
  });

  it('tipos y valores no válidos', () => {
    rejects(() => validateCreateIncidentInput({ ...valid, title: 5 }), 'title debe ser texto');
    rejects(() => validateCreateIncidentInput({ ...valid, title: '  ' }), 'title no puede estar vacío');
    rejects(() => validateCreateIncidentInput({ ...valid, severity: 'CRITICAL' }), 'severity debe ser uno de');
    rejects(() => validateCreateIncidentInput({ ...valid, severity: ' ' }), 'severity no puede estar vacía');
    rejects(() => validateCreateIncidentInput({ ...valid, severity: 3 }), 'severity debe ser uno de');
    rejects(() => validateCreateIncidentInput({ ...valid, elementId: 'abc' }), 'elementId no es un UUID válido');
    rejects(() => validateCreateIncidentInput({ ...valid, elementId: 7 }), 'elementId no es un UUID válido');
    rejects(() => validateCreateIncidentInput({ ...valid, description: 1 }), 'description debe ser texto');
  });

  it('rechaza propiedades del servidor u operaciones específicas, y desconocidas', () => {
    for (const field of ['id', 'status', 'reportedAt', 'updatedAt', 'resolvedAt', 'technicianId', 'technician', 'element']) {
      rejects(() => validateCreateIncidentInput({ ...valid, [field]: 'x' }), `no se permite enviar ${field}`);
    }
    rejects(() => validateCreateIncidentInput({ ...valid, priority: 1 }), 'campos no reconocidos: priority');
  });
});

describe('validateUpdateIncidentInput', () => {
  it('solo devuelve los campos enviados, normalizados', () => {
    assert.deepEqual(validateUpdateIncidentInput({ title: ' Nuevo ' }), { title: 'Nuevo' });
    assert.deepEqual(validateUpdateIncidentInput({ severity: 'low' }), { severity: 'low' });
    assert.deepEqual(validateUpdateIncidentInput({ description: ' d ' }), { description: 'd' });
  });

  it('description null, vacía o en blanco => null (elimina la propiedad)', () => {
    for (const description of [null, '', '  ']) {
      assert.deepEqual(validateUpdateIncidentInput({ description }), { description: null });
    }
  });

  it('title y severity no admiten null ni vacío', () => {
    rejects(() => validateUpdateIncidentInput({ title: null }), 'title no puede ser null');
    rejects(() => validateUpdateIncidentInput({ title: '' }), 'title no puede estar vacío');
    rejects(() => validateUpdateIncidentInput({ severity: null }), 'severity no puede ser null');
    rejects(() => validateUpdateIncidentInput({ severity: '' }), 'severity no puede estar vacía');
    rejects(() => validateUpdateIncidentInput({ severity: 'urgent' }), 'severity debe ser uno de');
  });

  it('exige al menos un campo editable', () => {
    rejects(() => validateUpdateIncidentInput({}), 'debe incluir al menos uno de: title, description, severity');
  });

  it('rechaza inmutables, gestionadas por el servidor, OCCURRED_ON y técnico', () => {
    for (const field of ['id', 'status', 'reportedAt', 'updatedAt', 'resolvedAt', 'elementId', 'element', 'technicianId', 'technician']) {
      rejects(() => validateUpdateIncidentInput({ title: 'x', [field]: 'y' }), `no se permite modificar ${field}`);
    }
    rejects(() => validateUpdateIncidentInput({ title: 'x', foo: 1 }), 'campos no reconocidos: foo');
  });

  it('cuerpo que no es objeto', () => {
    rejects(() => validateUpdateIncidentInput(null), 'objeto JSON');
  });
});

describe('validateAssignTechnicianInput', () => {
  it('normaliza technicianId', () => {
    assert.deepEqual(validateAssignTechnicianInput({ technicianId: UPPER }), { technicianId: UPPER.toLowerCase() });
  });

  it('errores', () => {
    rejects(() => validateAssignTechnicianInput({}), 'technicianId es obligatorio');
    rejects(() => validateAssignTechnicianInput({ technicianId: null }), 'technicianId es obligatorio');
    rejects(() => validateAssignTechnicianInput({ technicianId: 'x' }), 'technicianId no es un UUID válido');
    rejects(() => validateAssignTechnicianInput({ technicianId: EL, name: 'x' }), 'campos no reconocidos: name');
    rejects(() => validateAssignTechnicianInput([]), 'objeto JSON');
    rejects(() => validateAssignTechnicianInput(undefined), 'objeto JSON');
  });
});

describe('validateIncidentId', () => {
  it('normaliza a minúsculas y rechaza lo que no es UUID', () => {
    assert.equal(validateIncidentId(UPPER), UPPER.toLowerCase());
    for (const id of ['', 'abc', `${EL}x`, undefined, 5]) {
      assert.throws(() => validateIncidentId(id), { message: 'El identificador del incidente no es un UUID válido.' });
    }
  });
});

describe('validateListIncidentsQuery', () => {
  it('predeterminados', () => {
    assert.deepEqual(validateListIncidentsQuery({}), {
      page: 1, limit: 20, skip: 0, status: null, severity: null, elementId: null, search: null,
      sortBy: 'reportedAt', sortOrder: 'desc',
    });
    assert.deepEqual(validateListIncidentsQuery(undefined).sortBy, 'reportedAt');
  });

  it('valores admitidos y sentido predeterminado por campo', () => {
    const q = validateListIncidentsQuery({
      page: '2', limit: '10', status: 'in_progress', severity: 'high', elementId: UPPER, search: '  disco ', sortBy: 'title',
    });
    assert.deepEqual(q, {
      page: 2, limit: 10, skip: 10, status: 'in_progress', severity: 'high', elementId: UPPER.toLowerCase(),
      search: 'disco', sortBy: 'title', sortOrder: 'asc',
    });
    assert.equal(validateListIncidentsQuery({ sortBy: 'severity' }).sortOrder, 'desc');
    assert.equal(validateListIncidentsQuery({ sortBy: 'status' }).sortOrder, 'asc');
    assert.equal(validateListIncidentsQuery({ sortBy: 'updatedAt' }).sortOrder, 'desc');
    assert.equal(validateListIncidentsQuery({ sortBy: 'reportedAt', sortOrder: 'asc' }).sortOrder, 'asc');
  });

  it('vacíos y en blanco se tratan como ausentes', () => {
    assert.deepEqual(
      validateListIncidentsQuery({ page: '', status: ' ', severity: '', elementId: '', search: '  ', sortBy: '' }),
      validateListIncidentsQuery({}),
    );
  });

  it('acumula todos los problemas en orden', () => {
    assert.throws(
      () => validateListIncidentsQuery({
        foo: '1', page: '0', limit: '101', status: 'OPEN', severity: ['low', 'high'],
        elementId: 'x', search: 'a'.repeat(101), sortBy: 'id', sortOrder: 'up',
      }),
      {
        message: 'Parámetros de consulta no válidos: parámetros no reconocidos: foo; '
          + 'page debe ser un entero positivo; limit no puede ser mayor que 100; '
          + 'status debe ser uno de: open, in_progress, resolved, closed; severity no puede repetirse; '
          + 'elementId no es un UUID válido; search no puede superar 100 caracteres; '
          + 'sortBy debe ser uno de: reportedAt, updatedAt, title, severity, status; '
          + 'sortOrder debe ser uno de: asc, desc.',
      },
    );
  });

  it('page demasiado grande y parámetros que no son objeto', () => {
    rejects(() => validateListIncidentsQuery({ page: String(Number.MAX_SAFE_INTEGER), limit: '100' }), 'page es demasiado grande');
    rejects(() => validateListIncidentsQuery([]), 'Los parámetros de consulta no son válidos.');
  });
});

describe('validateElementIncidentsQuery', () => {
  it('filtros opcionales', () => {
    assert.deepEqual(validateElementIncidentsQuery({}), { status: null, severity: null });
    assert.deepEqual(validateElementIncidentsQuery({ status: 'closed', severity: 'low' }), { status: 'closed', severity: 'low' });
    assert.deepEqual(validateElementIncidentsQuery({ status: ' ' }), { status: null, severity: null });
  });

  it('rechaza desconocidos, repetidos y valores fuera del catálogo', () => {
    rejects(() => validateElementIncidentsQuery({ page: '1' }), 'parámetros no reconocidos: page');
    rejects(() => validateElementIncidentsQuery({ status: ['open', 'closed'] }), 'status no puede repetirse');
    rejects(() => validateElementIncidentsQuery({ severity: 'urgent' }), 'severity debe ser uno de');
    rejects(() => validateElementIncidentsQuery(null), 'no son válidos');
  });
});
