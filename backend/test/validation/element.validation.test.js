import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ValidationError } from '../../src/errors/http-errors.js';
import {
  ELEMENT_KINDS,
  ELEMENT_SORT_FIELDS,
  ELEMENT_STATUSES,
  validateCreateElementInput,
  validateElementId,
  validateEmptyBody,
  validateListElementsQuery,
  validateUpdateElementInput,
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

describe('validateListElementsQuery', () => {
  /** Simula req.query de Express 5 (parser 'simple'): objeto sin prototipo. */
  const q = (params) => Object.assign(Object.create(null), params);

  it('aplica los valores predeterminados sin parámetros', () => {
    assert.deepEqual(validateListElementsQuery(q({})), {
      page: 1, limit: 20, skip: 0, kind: null, status: null, search: null, sortBy: 'createdAt', sortOrder: 'desc',
    });
    assert.deepEqual(validateListElementsQuery(), validateListElementsQuery(q({})));
  });

  it('acepta todos los parámetros válidos y calcula skip', () => {
    assert.deepEqual(validateListElementsQuery(q({
      page: '3', limit: '100', kind: 'access_point', status: 'inactive', search: 'web', sortBy: 'updatedAt', sortOrder: 'asc',
    })), {
      page: 3, limit: 100, skip: 200, kind: 'access_point', status: 'inactive', search: 'web', sortBy: 'updatedAt', sortOrder: 'asc',
    });
  });

  it('acepta todos los kind y status del modelo v0.3', () => {
    assert.deepEqual(ELEMENT_STATUSES, ['active', 'inactive']);
    for (const kind of ELEMENT_KINDS) assert.equal(validateListElementsQuery(q({ kind })).kind, kind);
    for (const status of ELEMENT_STATUSES) assert.equal(validateListElementsQuery(q({ status })).status, status);
  });

  describe('orden', () => {
    it('admite exactamente los cinco campos aprobados', () => {
      assert.deepEqual(ELEMENT_SORT_FIELDS, ['name', 'kind', 'status', 'createdAt', 'updatedAt']);
    });

    for (const [sortBy, expected] of [
      ['name', 'asc'], ['kind', 'asc'], ['status', 'asc'], ['createdAt', 'desc'], ['updatedAt', 'desc'],
    ]) {
      it(`sortBy=${sortBy} sin sortOrder usa ${expected}`, () => {
        assert.equal(validateListElementsQuery(q({ sortBy })).sortOrder, expected);
      });
    }

    it('un sortOrder explícito prevalece sobre el predeterminado', () => {
      assert.equal(validateListElementsQuery(q({ sortBy: 'name', sortOrder: 'desc' })).sortOrder, 'desc');
      assert.equal(validateListElementsQuery(q({ sortBy: 'createdAt', sortOrder: 'asc' })).sortOrder, 'asc');
    });

    it('solo sortOrder: sortBy conserva createdAt', () => {
      const { sortBy, sortOrder } = validateListElementsQuery(q({ sortOrder: 'asc' }));
      assert.equal(sortBy, 'createdAt');
      assert.equal(sortOrder, 'asc');
    });
  });

  describe('valores vacíos', () => {
    it('se tratan como ausentes y aplican los predeterminados', () => {
      const params = { page: '', limit: ' ', kind: '', status: '  ', search: '   ', sortBy: '', sortOrder: '' };
      assert.deepEqual(validateListElementsQuery(q(params)), validateListElementsQuery(q({})));
    });
  });

  describe('search', () => {
    it('se recorta', () => {
      assert.equal(validateListElementsQuery(q({ search: '  srv web  ' })).search, 'srv web');
    });

    it('conserva caracteres especiales y acentos tal cual (se tratan literalmente en la consulta)', () => {
      const raw = ".*(a+)+$ %_'\" Ñandú";
      assert.equal(validateListElementsQuery(q({ search: raw })).search, raw);
    });

    it('admite 100 caracteres tras el recorte y rechaza 101', () => {
      assert.equal(validateListElementsQuery(q({ search: ` ${'a'.repeat(100)} ` })).search.length, 100);
      assertInvalid(() => validateListElementsQuery(q({ search: 'a'.repeat(101) })), /search no puede superar 100 caracteres/);
    });

    it('cuenta caracteres Unicode, no unidades UTF-16', () => {
      const emoji = '😀'.repeat(100); // 200 unidades UTF-16, 100 caracteres
      assert.equal(validateListElementsQuery(q({ search: emoji })).search, emoji);
    });
  });

  describe('page y limit estrictos', () => {
    for (const value of ['0', '-1', '1.5', '1e2', '+2', '01', 'abc', '2 ', '0x10', '9007199254740993']) {
      it(`rechaza page=${JSON.stringify(value)}`, () => {
        assertInvalid(() => validateListElementsQuery(q({ page: value })), /page debe ser un entero positivo/);
      });
    }

    for (const value of ['0', '-5', '10.0', '1e1', 'veinte']) {
      it(`rechaza limit=${JSON.stringify(value)}`, () => {
        assertInvalid(() => validateListElementsQuery(q({ limit: value })), /limit debe ser un entero positivo/);
      });
    }

    it('limit admite 100 y rechaza 101', () => {
      assert.equal(validateListElementsQuery(q({ limit: '100' })).limit, 100);
      assertInvalid(() => validateListElementsQuery(q({ limit: '101' })), /limit no puede ser mayor que 100/);
    });

    it('rechaza una página cuyo desplazamiento no es un entero seguro', () => {
      assertInvalid(
        () => validateListElementsQuery(q({ page: String(Number.MAX_SAFE_INTEGER), limit: '100' })),
        /page es demasiado grande/,
      );
    });
  });

  describe('catálogos exactos', () => {
    for (const [name, value, fragment] of [
      ['kind', 'printer', /kind debe ser uno de/],
      ['kind', 'SERVER', /kind debe ser uno de/],
      ['kind', ' server ', /kind debe ser uno de/],
      ['status', 'deleted', /status debe ser uno de: active, inactive/],
      ['status', 'Active', /status debe ser uno de/],
      ['sortBy', 'id', /sortBy debe ser uno de: name, kind, status, createdAt, updatedAt/],
      ['sortBy', 'createdat', /sortBy debe ser uno de/],
      ['sortOrder', 'DESC', /sortOrder debe ser uno de: asc, desc/],
      ['sortOrder', 'descending', /sortOrder debe ser uno de/],
    ]) {
      it(`rechaza ${name}=${JSON.stringify(value)}`, () => {
        assertInvalid(() => validateListElementsQuery(q({ [name]: value })), fragment);
      });
    }
  });

  it('rechaza parámetros desconocidos, incluso vacíos', () => {
    assertInvalid(() => validateListElementsQuery(q({ foo: '1' })), /parámetros no reconocidos: foo/);
    assertInvalid(() => validateListElementsQuery(q({ offset: '' })), /parámetros no reconocidos: offset/);
    assertInvalid(() => validateListElementsQuery(q({ 'x[y]': '1' })), /parámetros no reconocidos: x\[y\]/);
  });

  it('rechaza parámetros repetidos (arrays)', () => {
    assertInvalid(() => validateListElementsQuery(q({ kind: ['server', 'router'] })), /kind no puede repetirse/);
    assertInvalid(() => validateListElementsQuery(q({ page: ['1', '2'] })), /page no puede repetirse/);
  });

  it('informa todos los problemas en un solo mensaje', () => {
    assertInvalid(
      () => validateListElementsQuery(q({ foo: '1', page: '0', status: 'x' })),
      /parámetros no reconocidos: foo.*page debe ser un entero positivo.*status debe ser uno de/,
    );
  });
});

describe('validateUpdateElementInput', () => {
  it('devuelve solo los campos enviados, recortados', () => {
    assert.deepEqual(validateUpdateElementInput({ name: '  SRV-02 ' }), { name: 'SRV-02' });
    assert.deepEqual(validateUpdateElementInput({ kind: 'router' }), { kind: 'router' });
    assert.deepEqual(
      validateUpdateElementInput({ name: 'A', kind: 'server', description: ' Web ', location: ' Rack 1 ' }),
      { name: 'A', kind: 'server', description: 'Web', location: 'Rack 1' },
    );
  });

  it('acepta todos los kind del catálogo del modelo v0.3', () => {
    for (const kind of ELEMENT_KINDS) {
      assert.deepEqual(validateUpdateElementInput({ kind }), { kind });
    }
  });

  it('los campos ausentes no aparecen en los cambios (permanecen sin cambios)', () => {
    const changes = validateUpdateElementInput({ location: 'Sala 4' });
    assert.deepEqual(Object.keys(changes), ['location']);
  });

  describe('eliminación de opcionales', () => {
    for (const [caso, value] of [['null', null], ['cadena vacía', ''], ['solo espacios', '  \t ']]) {
      it(`description y location con ${caso} se convierten en null (eliminar la propiedad)`, () => {
        assert.deepEqual(
          validateUpdateElementInput({ description: value, location: value }),
          { description: null, location: null },
        );
      });
    }
  });

  it('rechaza opcionales que no son texto', () => {
    for (const value of [1, true, {}, []]) {
      assertInvalid(() => validateUpdateElementInput({ description: value }), /description debe ser texto/);
      assertInvalid(() => validateUpdateElementInput({ location: value }), /location debe ser texto/);
    }
  });

  describe('name', () => {
    for (const [caso, value, fragment] of [
      ['null', null, /name no puede ser null/],
      ['vacío', '', /name no puede estar vacío/],
      ['en blanco', '   ', /name no puede estar vacío/],
      ['número', 5, /name debe ser texto/],
      ['objeto', { a: 1 }, /name debe ser texto/],
    ]) {
      it(`rechaza name ${caso}`, () => {
        assertInvalid(() => validateUpdateElementInput({ name: value }), fragment);
      });
    }
  });

  describe('kind', () => {
    for (const [caso, value, fragment] of [
      ['null', null, /kind no puede ser null/],
      ['vacío', '', /kind no puede estar vacío/],
      ['en blanco', '  ', /kind no puede estar vacío/],
      ['fuera del catálogo', 'printer', /kind debe ser uno de/],
      ['en mayúsculas', 'Server', /kind debe ser uno de/],
      ['con espacios', ' server ', /kind debe ser uno de/],
      ['número', 1, /kind debe ser uno de/],
    ]) {
      it(`rechaza kind ${caso}`, () => {
        assertInvalid(() => validateUpdateElementInput({ kind: value }), fragment);
      });
    }
  });

  describe('propiedades inmutables, gestionadas por el servidor o por operaciones específicas', () => {
    for (const field of ['id', 'status', 'createdAt', 'updatedAt']) {
      it(`rechaza ${field}, aunque vaya con un campo editable válido`, () => {
        assertInvalid(
          () => validateUpdateElementInput({ name: 'A', [field]: field === 'status' ? 'active' : 'x' }),
          new RegExp(`no se permite modificar ${field}`),
        );
      });
    }
  });

  it('rechaza campos no reconocidos', () => {
    assertInvalid(() => validateUpdateElementInput({ name: 'A', color: 'rojo' }), /campos no reconocidos: color/);
  });

  it('rechaza un objeto vacío o sin campos editables', () => {
    assertInvalid(() => validateUpdateElementInput({}), /debe incluir al menos uno de: name, kind, description, location/);
    assertInvalid(() => validateUpdateElementInput({ status: 'inactive' }), /debe incluir al menos uno de/);
  });

  it('rechaza cuerpos que no son objetos', () => {
    for (const body of [undefined, null, 'texto', 3, [], [{ name: 'A' }]]) {
      assertInvalid(() => validateUpdateElementInput(body), /objeto JSON/);
    }
  });

  it('informa todos los problemas en un solo mensaje', () => {
    assertInvalid(
      () => validateUpdateElementInput({ name: '', kind: 'printer', status: 'active', x: 1 }),
      /no se permite modificar status; campos no reconocidos: x; name no puede estar vacío; kind debe ser uno de/,
    );
  });

  it('nunca devuelve status, id ni fechas', () => {
    const changes = validateUpdateElementInput({ name: 'A', kind: 'other', description: null, location: 'L' });
    assert.deepEqual(Object.keys(changes).sort(), ['description', 'kind', 'location', 'name']);
  });
});

describe('validateEmptyBody', () => {
  it('acepta una petición sin cuerpo o con un objeto vacío', () => {
    assert.doesNotThrow(() => validateEmptyBody(undefined));
    assert.doesNotThrow(() => validateEmptyBody({}));
  });

  it('rechaza cualquier dato en el cuerpo', () => {
    for (const body of [{ status: 'inactive' }, { force: true }, [], null, 'x']) {
      assertInvalid(() => validateEmptyBody(body), /no admite datos en el cuerpo/);
    }
  });
});
