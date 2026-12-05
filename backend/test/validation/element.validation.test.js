import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ValidationError } from '../../src/errors/http-errors.js';
import {
  ELEMENT_KINDS,
  validateCreateElementInput,
  validateElementId,
} from '../../src/validation/element.validation.js';

/** Comprueba que lanza ValidationError (400) cuyo mensaje contiene el fragmento. */
function assertInvalid(fn, fragment) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof ValidationError);
    assert.equal(err.status, 400);
    if (fragment) assert.match(err.message, fragment);
    return true;
  });
}

describe('validateCreateElementInput', () => {
  it('acepta un elemento mínimo válido', () => {
    assert.deepEqual(validateCreateElementInput({ name: 'SRV-WEB-01', kind: 'server' }), {
      name: 'SRV-WEB-01',
      kind: 'server',
      optional: {},
    });
  });

  it('acepta todos los kind del catálogo del modelo v0.3', () => {
    assert.deepEqual(ELEMENT_KINDS, [
      'server', 'router', 'switch', 'computer', 'database', 'application',
      'service', 'firewall', 'access_point', 'storage', 'other',
    ]);
    for (const kind of ELEMENT_KINDS) {
      assert.equal(validateCreateElementInput({ name: 'x', kind }).kind, kind);
    }
  });

  it('elimina los espacios iniciales y finales de name', () => {
    assert.equal(validateCreateElementInput({ name: '  SRV-01  ', kind: 'server' }).name, 'SRV-01');
  });

  describe('name ausente o inválido', () => {
    for (const [caso, name, fragment] of [
      ['ausente', undefined, /name es obligatorio/],
      ['null', null, /name es obligatorio/],
      ['vacío', '', /name no puede estar vacío/],
      ['solo espacios', '   ', /name no puede estar vacío/],
      ['número', 123, /name debe ser texto/],
      ['objeto', { a: 1 }, /name debe ser texto/],
    ]) {
      it(`rechaza name ${caso}`, () => {
        assertInvalid(() => validateCreateElementInput({ name, kind: 'server' }), fragment);
      });
    }
  });

  describe('kind no permitido', () => {
    for (const [caso, kind, fragment] of [
      ['ausente', undefined, /kind es obligatorio/],
      ['vacío', '', /kind es obligatorio/],
      ['fuera del catálogo', 'printer', /kind debe ser uno de/],
      ['en mayúsculas', 'SERVER', /kind debe ser uno de/],
      ['con espacios', ' server ', /kind debe ser uno de/],
      ['no texto', 1, /kind debe ser uno de/],
    ]) {
      it(`rechaza kind ${caso}`, () => {
        assertInvalid(() => validateCreateElementInput({ name: 'x', kind }), fragment);
      });
    }
  });

  describe('propiedades opcionales', () => {
    it('conserva description y location con texto, sin espacios sobrantes', () => {
      const { optional } = validateCreateElementInput({
        name: 'x', kind: 'server', description: '  Servidor web  ', location: 'Rack 3',
      });
      assert.deepEqual(optional, { description: 'Servidor web', location: 'Rack 3' });
    });

    it('omite las ausentes, null, vacías o en blanco (no se almacenan)', () => {
      for (const value of [undefined, null, '', '   ']) {
        const { optional } = validateCreateElementInput({
          name: 'x', kind: 'server', description: value, location: value,
        });
        assert.deepEqual(optional, {});
      }
    });

    it('rechaza opcionales que no son texto', () => {
      assertInvalid(() => validateCreateElementInput({ name: 'x', kind: 'server', description: 5 }), /description debe ser texto/);
      assertInvalid(() => validateCreateElementInput({ name: 'x', kind: 'server', location: ['a'] }), /location debe ser texto/);
    });
  });

  describe('propiedades gestionadas por el servidor', () => {
    for (const field of ['id', 'status', 'createdAt', 'updatedAt']) {
      it(`rechaza ${field} enviado por el cliente`, () => {
        assertInvalid(
          () => validateCreateElementInput({ name: 'x', kind: 'server', [field]: 'valor' }),
          new RegExp(`no se permite enviar ${field}`),
        );
      });
    }
  });

  it('rechaza campos no reconocidos', () => {
    assertInvalid(() => validateCreateElementInput({ name: 'x', kind: 'server', foo: 1 }), /campos no reconocidos: foo/);
  });

  it('rechaza cuerpos que no son objetos', () => {
    for (const body of [undefined, null, 'texto', 42, ['name']]) {
      assertInvalid(() => validateCreateElementInput(body), /debe ser un objeto JSON/);
    }
  });

  it('informa todos los problemas en un solo mensaje', () => {
    assertInvalid(() => validateCreateElementInput({ kind: 'x', id: '1' }), /id.*name es obligatorio.*kind debe ser uno de/);
  });
});

describe('validateElementId', () => {
  it('acepta un UUID válido', () => {
    const id = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
    assert.equal(validateElementId(id), id);
  });

  it('normaliza a minúsculas', () => {
    assert.equal(validateElementId('3F2B8C1E-9A4D-4E6F-8B7A-1C2D3E4F5A6B'), '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b');
  });

  for (const id of [
    'abc',
    '',
    '3f2b8c1e9a4d4e6f8b7a1c2d3e4f5a6b',
    '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6',
    '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6bz',
    'g f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6',
    "' OR 1=1 //",
    undefined,
    123,
  ]) {
    it(`rechaza ${JSON.stringify(id)}`, () => {
      assertInvalid(() => validateElementId(id), /no es un UUID válido/);
    });
  }
});
