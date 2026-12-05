import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { WriteQueueFullError, WriteQueueTimeoutError } from '../../src/infrastructure/write-queue.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler.js';

const SECRET = 'neo4j+s://usuario:contraseña-secreta@instancia.databases.neo4j.io';

/** Respuesta simulada de Express: registra el estado y el cuerpo enviados. */
function mockRes() {
  return {
    statusCode: undefined,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

const req = { method: 'POST', originalUrl: '/api/prueba' };
const next = () => assert.fail('next() no debe llamarse');

function handle(err) {
  const res = mockRes();
  errorHandler(err, req, res, next);
  return res;
}

/** Comprueba que el cuerpo serializado no contiene datos internos. */
function assertNoLeak(body, ...fragments) {
  const text = JSON.stringify(body);
  assert.doesNotMatch(text, /\n\s+at /, 'no debe contener stack traces');
  assert.ok(!('stack' in body), 'no debe incluir la propiedad stack');
  for (const fragment of fragments) {
    assert.ok(!text.includes(fragment), `no debe contener "${fragment}"`);
  }
}

describe('errorHandler', () => {
  let consoleError;

  beforeEach(() => {
    consoleError = mock.method(console, 'error', () => {});
  });

  afterEach(() => {
    consoleError.mock.restore();
  });

  describe('errores de la cola global de escritura', () => {
    it('WriteQueueFullError devuelve 503 con WRITE_QUEUE_FULL', () => {
      const res = handle(new WriteQueueFullError());
      assert.equal(res.statusCode, 503);
      assert.deepEqual(res.body, {
        status: 'error',
        code: 'WRITE_QUEUE_FULL',
        message: 'El sistema está procesando demasiadas operaciones. Inténtelo nuevamente.',
      });
    });

    it('WriteQueueTimeoutError devuelve 503 con WRITE_QUEUE_TIMEOUT', () => {
      const res = handle(new WriteQueueTimeoutError());
      assert.equal(res.statusCode, 503);
      assert.deepEqual(res.body, {
        status: 'error',
        code: 'WRITE_QUEUE_TIMEOUT',
        message: 'La operación no pudo comenzar dentro del tiempo permitido.',
      });
    });

    it('no se tratan como errores internos 500', () => {
      for (const err of [new WriteQueueFullError(), new WriteQueueTimeoutError()]) {
        const res = handle(err);
        assert.notEqual(res.statusCode, 500);
        assert.notEqual(res.body.message, 'Error interno del servidor.');
      }
      assert.equal(consoleError.mock.callCount(), 0, 'no se registran como error interno');
    });

    it('no exponen stack traces', () => {
      assertNoLeak(handle(new WriteQueueFullError()).body);
      assertNoLeak(handle(new WriteQueueTimeoutError()).body);
    });
  });

  describe('comportamiento previo conservado', () => {
    it('JSON inválido devuelve 400', () => {
      const err = Object.assign(new SyntaxError('Unexpected token } in JSON'), { type: 'entity.parse.failed', status: 400 });
      const res = handle(err);
      assert.equal(res.statusCode, 400);
      assert.deepEqual(res.body, { status: 'error', message: 'El cuerpo JSON no es válido.' });
    });

    it('cuerpo demasiado grande devuelve 413', () => {
      const err = Object.assign(new Error('request entity too large'), { type: 'entity.too.large', status: 413 });
      const res = handle(err);
      assert.equal(res.statusCode, 413);
      assert.deepEqual(res.body, { status: 'error', message: 'El cuerpo de la solicitud es demasiado grande.' });
    });

    it('un error 4xx de cliente conserva su mensaje', () => {
      const res = handle(Object.assign(new Error('Elemento no válido.'), { status: 400 }));
      assert.equal(res.statusCode, 400);
      assert.deepEqual(res.body, { status: 'error', message: 'Elemento no válido.' });
      assert.equal(consoleError.mock.callCount(), 0);
    });

    it('notFoundHandler devuelve 404', () => {
      const res = mockRes();
      notFoundHandler(req, res);
      assert.equal(res.statusCode, 404);
      assert.deepEqual(res.body, { status: 'error', message: 'Recurso no encontrado.' });
    });

    it('un error 500 genérico devuelve el mensaje genérico', () => {
      const err = Object.assign(new Error(`Fallo interno con ${SECRET}`), { status: 500 });
      const res = handle(err);
      assert.equal(res.statusCode, 500);
      assert.deepEqual(res.body, { status: 'error', message: 'Error interno del servidor.' });
      assert.equal(consoleError.mock.callCount(), 1);
    });

    it('un error desconocido devuelve 500 sin información interna', () => {
      const err = new TypeError(`Cannot read properties of undefined (${SECRET})`);
      err.code = 'ServiceUnavailable';
      const res = handle(err);
      assert.equal(res.statusCode, 500);
      assert.deepEqual(res.body, { status: 'error', message: 'Error interno del servidor.' });
      assertNoLeak(res.body, SECRET, 'contraseña-secreta', 'Cannot read properties', 'ServiceUnavailable');
    });

    it('un estado fuera de rango se trata como 500', () => {
      const res = handle(Object.assign(new Error(SECRET), { status: 200 }));
      assert.equal(res.statusCode, 500);
      assertNoLeak(res.body, SECRET);
    });

    it('el registro de errores 500 no incluye el mensaje ni el stack', () => {
      handle(Object.assign(new Error(`detalle con ${SECRET}`), { status: 500 }));
      const logged = consoleError.mock.calls.map((c) => c.arguments.join(' ')).join('\n');
      assert.ok(!logged.includes(SECRET));
      assert.doesNotMatch(logged, /\n\s+at /);
    });
  });
});
