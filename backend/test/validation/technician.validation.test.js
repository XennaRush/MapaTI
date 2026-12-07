import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  validateCreateTechnicianInput,
  validateListTechniciansQuery,
  validateTechnicianId,
  validateUpdateTechnicianInput,
} from '../../src/validation/technician.validation.js';

function rejects(fn, ...fragments) {
  assert.throws(fn, (error) => {
    assert.equal(error.name, 'ValidationError');
    for (const fragment of fragments) assert.ok(error.message.includes(fragment), `${error.message} ⊅ ${fragment}`);
    return true;
  });
}

describe('validateCreateTechnicianInput', () => {
  it('normaliza name, specialty y email (recorte y minúsculas, 3.3)', () => {
    assert.deepEqual(
      validateCreateTechnicianInput({ name: '  Ana Pérez ', specialty: ' Redes ', email: '  Ana.Perez@Example.COM ' }),
      { name: 'Ana Pérez', optional: { specialty: 'Redes', email: 'ana.perez@example.com' } },
    );
  });

  it('opcionales ausentes, null o en blanco no se almacenan', () => {
    for (const value of [undefined, null, '', '   ']) {
      assert.deepEqual(validateCreateTechnicianInput({ name: 'A', specialty: value, email: value }),
        { name: 'A', optional: {} });
    }
  });

  it('name obligatorio, texto no vacío', () => {
    rejects(() => validateCreateTechnicianInput({}), 'name es obligatorio');
    rejects(() => validateCreateTechnicianInput({ name: null }), 'name es obligatorio');
    rejects(() => validateCreateTechnicianInput({ name: 3 }), 'name debe ser texto');
    rejects(() => validateCreateTechnicianInput({ name: '  ' }), 'name no puede estar vacío');
  });

  it('formato de email', () => {
    for (const email of ['ana', 'ana@', '@example.com', 'ana@example', 'a b@example.com', 'ana@@example.com',
      'ana@example..com', 'ana@.example.com', `${'a'.repeat(250)}@x.com`]) {
      rejects(() => validateCreateTechnicianInput({ name: 'A', email }), 'email');
    }
    rejects(() => validateCreateTechnicianInput({ name: 'A', email: 5 }), 'email debe ser texto');
    for (const email of ['a@b.co', 'ana+soporte@sub.example.org']) {
      assert.equal(validateCreateTechnicianInput({ name: 'A', email }).optional.email, email);
    }
  });

  it('rechaza id y active (servidor / operaciones específicas) y desconocidos', () => {
    rejects(() => validateCreateTechnicianInput({ name: 'A', active: false }), 'no se permite enviar active');
    rejects(() => validateCreateTechnicianInput({ name: 'A', id: 'x' }), 'no se permite enviar id');
    rejects(() => validateCreateTechnicianInput({ name: 'A', phone: '1' }), 'campos no reconocidos: phone');
    rejects(() => validateCreateTechnicianInput({ name: 'A', specialty: 1 }), 'specialty debe ser texto');
  });

  it('acumula todos los problemas', () => {
    assert.throws(() => validateCreateTechnicianInput({ active: true, x: 1, email: 'bad' }), {
      message: 'Datos del técnico no válidos: no se permite enviar active: los asigna el servidor; '
        + 'campos no reconocidos: x; name es obligatorio; email no tiene un formato válido.',
    });
  });

  it('cuerpo que no es objeto', () => {
    for (const body of [undefined, null, [], 'x']) rejects(() => validateCreateTechnicianInput(body), 'objeto JSON');
  });
});

describe('validateListTechniciansQuery', () => {
  it('predeterminados y valores', () => {
    assert.deepEqual(validateListTechniciansQuery({}), {
      page: 1, limit: 20, skip: 0, active: null, search: null, sortBy: 'name', sortOrder: 'asc',
    });
    assert.deepEqual(validateListTechniciansQuery({ active: 'false', search: ' ana ', page: '2', limit: '5', sortOrder: 'desc' }), {
      page: 2, limit: 5, skip: 5, active: false, search: 'ana', sortBy: 'name', sortOrder: 'desc',
    });
    assert.equal(validateListTechniciansQuery({ active: 'true' }).active, true);
    assert.equal(validateListTechniciansQuery({ active: ' ' }).active, null);
  });

  it('mismas reglas comunes que los demás listados', () => {
    assert.throws(
      () => validateListTechniciansQuery({
        email: 'x', page: '-1', limit: '1000', active: 'TRUE', search: ['a', 'b'], sortBy: 'email', sortOrder: 'down',
      }),
      {
        message: 'Parámetros de consulta no válidos: parámetros no reconocidos: email; '
          + 'page debe ser un entero positivo; limit no puede ser mayor que 100; active debe ser uno de: true, false; '
          + 'search no puede repetirse; sortBy debe ser uno de: name; sortOrder debe ser uno de: asc, desc.',
      },
    );
    rejects(() => validateListTechniciansQuery({ search: 'a'.repeat(101) }), 'search no puede superar 100 caracteres');
    rejects(() => validateListTechniciansQuery({ page: String(Number.MAX_SAFE_INTEGER), limit: '100' }), 'page es demasiado grande');
    rejects(() => validateListTechniciansQuery(null), 'no son válidos');
  });
});

describe('validateTechnicianId', () => {
  it('normaliza y rechaza', () => {
    assert.equal(validateTechnicianId('AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    assert.throws(() => validateTechnicianId('x'), { message: 'El identificador del técnico no es un UUID válido.' });
  });
});

describe('validateUpdateTechnicianInput (PATCH, 6.12)', () => {
  it('name válido: recortado; campos omitidos no aparecen (conservan su valor)', () => {
    assert.deepEqual(validateUpdateTechnicianInput({ name: '  Ana Pérez ' }), { name: 'Ana Pérez' });
  });

  it('name vacío, null o no texto: 400', () => {
    rejects(() => validateUpdateTechnicianInput({ name: '   ' }), 'name no puede estar vacío');
    rejects(() => validateUpdateTechnicianInput({ name: null }), 'name no puede ser null');
    rejects(() => validateUpdateTechnicianInput({ name: 7 }), 'name debe ser texto');
  });

  it('specialty válida (recortada); null o en blanco => null (eliminar)', () => {
    assert.deepEqual(validateUpdateTechnicianInput({ specialty: ' Redes ' }), { specialty: 'Redes' });
    for (const value of [null, '', '   ']) {
      assert.deepEqual(validateUpdateTechnicianInput({ specialty: value }), { specialty: null });
    }
    rejects(() => validateUpdateTechnicianInput({ specialty: 3 }), 'specialty debe ser texto');
  });

  it('email válido, normalizado (recorte y minúsculas); null o en blanco => null (eliminar)', () => {
    assert.deepEqual(validateUpdateTechnicianInput({ email: '  Ana.Perez@Example.COM ' }), { email: 'ana.perez@example.com' });
    for (const value of [null, '', '  ']) {
      assert.deepEqual(validateUpdateTechnicianInput({ email: value }), { email: null });
    }
  });

  it('email inválido: mismas reglas que el registro', () => {
    for (const value of ['no', 'a@b', 'a b@c.co', 'a@@b.co', 3]) {
      assert.throws(() => validateUpdateTechnicianInput({ email: value }), { name: 'ValidationError' });
    }
    rejects(() => validateUpdateTechnicianInput({ email: `${'a'.repeat(250)}@b.co` }), 'no puede superar 254');
  });

  it('actualización combinada', () => {
    assert.deepEqual(validateUpdateTechnicianInput({ name: 'B', specialty: null, email: 'B@X.CO' }),
      { name: 'B', specialty: null, email: 'b@x.co' });
  });

  it('id, active y fechas: no se permite modificarlos', () => {
    rejects(() => validateUpdateTechnicianInput({ name: 'A', active: false }), 'no se permite modificar active');
    rejects(() => validateUpdateTechnicianInput({ name: 'A', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }), 'no se permite modificar id');
    rejects(() => validateUpdateTechnicianInput({ name: 'A', createdAt: 'x', updatedAt: 'y' }), 'no se permite modificar createdAt, updatedAt');
    rejects(() => validateUpdateTechnicianInput({ active: true }), 'no se permite modificar active', 'debe incluir al menos uno de');
  });

  it('propiedades desconocidas: 400', () => {
    rejects(() => validateUpdateTechnicianInput({ name: 'A', phone: '1', role: 'x' }), 'campos no reconocidos: phone, role');
  });

  it('sin campos editables ({}) o cuerpo que no es objeto: 400', () => {
    rejects(() => validateUpdateTechnicianInput({}), 'debe incluir al menos uno de: name, specialty, email');
    rejects(() => validateUpdateTechnicianInput({ name: undefined }), 'debe incluir al menos uno de');
    for (const body of [null, [], 'x', 3]) {
      rejects(() => validateUpdateTechnicianInput(body), 'debe ser un objeto JSON');
    }
  });

  it('acumula todos los problemas en un mensaje', () => {
    rejects(() => validateUpdateTechnicianInput({ name: '', email: 'no', active: true }),
      'no se permite modificar active', 'name no puede estar vacío', 'email no tiene un formato válido');
  });
});
