import { describe, expect, it, vi } from 'vitest';

import { jsonResponse } from '../../test/utils.jsx';
import { ApiError, buildQueryString, createApiClient, errorMessageFor, WRITE_TIMEOUT_MS } from './client.js';

const BASE = 'http://api.test';

function clientWith(fetchImpl, options = {}) {
  return createApiClient({ baseUrl: BASE, fetchImpl, ...options });
}

describe('mismo origen y sesión', () => {
  it("URL base '': rutas relativas (/api…) con la cookie de sesión del propio origen", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { status: 'ok' }));
    await createApiClient({ baseUrl: '', fetchImpl }).request('/api/me');
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('/api/me');
    expect(init.credentials).toBe('same-origin');
    expect(init.headers).not.toHaveProperty('Authorization');
  });

  it('sin URL base (null): error de configuración sin llamada de red', async () => {
    const fetchImpl = vi.fn();
    await expect(createApiClient({ baseUrl: null, fetchImpl }).request('/api/me')).rejects.toMatchObject({ kind: 'config' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('un 401 (con o sin cuerpo JSON) avisa a onUnauthorized y lanza el ApiError', async () => {
    for (const response of [() => jsonResponse(401, { status: 'error', code: 'UNAUTHENTICATED', message: 'Sesión no válida o caducada. Inicie sesión de nuevo.' }), () => new Response('x', { status: 401 })]) {
      const onUnauthorized = vi.fn();
      const error = await clientWith(async () => response(), { onUnauthorized }).request('/api/elements').catch((e) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error.status).toBe(401);
      expect(onUnauthorized).toHaveBeenCalledWith('/api/elements');
    }
  });

  it('otros errores (403, 404, 500) no avisan a onUnauthorized', async () => {
    for (const status of [403, 404, 500]) {
      const onUnauthorized = vi.fn();
      await clientWith(async () => jsonResponse(status, { status: 'error', message: 'x' }), { onUnauthorized }).request('/api/x').catch(() => {});
      expect(onUnauthorized).not.toHaveBeenCalled();
    }
  });
});

describe('buildQueryString', () => {
  it('omite undefined, null y cadenas vacías y codifica los valores', () => {
    expect(buildQueryString({ page: 1, kind: null, status: undefined, search: '', q: 'a b&c' })).toBe('?page=1&q=a+b%26c');
  });

  it('sin parámetros devuelve cadena vacía', () => {
    expect(buildQueryString({})).toBe('');
    expect(buildQueryString()).toBe('');
  });
});

describe('createApiClient.request', () => {
  it('compone la URL, envía Accept JSON y devuelve el cuerpo', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { status: 'ok', data: [] }));
    const body = await clientWith(fetchImpl).request('/api/elements', { query: { page: 2, kind: null } });
    expect(body).toEqual({ status: 'ok', data: [] });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://api.test/api/elements?page=2');
    expect(init.method).toBe('GET');
    expect(init.headers).toEqual({ Accept: 'application/json' });
    expect(init.body).toBeUndefined();
  });

  it('un GET no envía Content-Type (petición simple: sin preflight CORS)', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, {}));
    await clientWith(fetchImpl).request('/api/health');
    expect(fetchImpl.mock.calls[0][1].headers['Content-Type']).toBeUndefined();
  });

  it('con cuerpo, lo serializa como JSON con Content-Type', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(201, { status: 'ok' }));
    await clientWith(fetchImpl).request('/api/x', { method: 'POST', body: { name: 'A' } });
    const init = fetchImpl.mock.calls[0][1];
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.body).toBe('{"name":"A"}');
  });

  it('204 devuelve null sin leer cuerpo', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    expect(await clientWith(fetchImpl).request('/api/x', { method: 'DELETE' })).toBeNull();
  });

  it('200 sin cuerpo devuelve null', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 200 }));
    expect(await clientWith(fetchImpl).request('/api/x')).toBeNull();
  });

  it('400: usa el mensaje público del backend', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(400, { status: 'error', message: 'Parámetros de consulta no válidos: limit no puede ser mayor que 100.' }));
    const error = await clientWith(fetchImpl).request('/api/elements').catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: 'http', status: 400, code: null, message: 'Parámetros de consulta no válidos: limit no puede ser mayor que 100.' });
  });

  it('404: mensaje del backend', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(404, { status: 'error', message: 'Elemento no encontrado.' }));
    await expect(clientWith(fetchImpl).request('/api/elements/x')).rejects.toMatchObject({ status: 404, message: 'Elemento no encontrado.' });
  });

  it('503 de la cola: conserva el código y el mensaje público', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(503, { status: 'error', code: 'WRITE_QUEUE_FULL', message: 'El sistema está procesando demasiadas operaciones. Inténtelo nuevamente.' }));
    await expect(clientWith(fetchImpl).request('/api/elements', { method: 'POST', body: {} }))
      .rejects.toMatchObject({ status: 503, code: 'WRITE_QUEUE_FULL', message: 'El sistema está procesando demasiadas operaciones. Inténtelo nuevamente.' });
  });

  it('500: nunca muestra el texto recibido, usa un mensaje propio', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(500, { status: 'error', message: 'Neo4jError bolt://host secreto' }));
    const error = await clientWith(fetchImpl).request('/api/elements').catch((e) => e);
    expect(error).toMatchObject({ kind: 'http', status: 500 });
    expect(error.message).not.toMatch(/bolt|secreto|Neo4j/);
    expect(error.message).toBe('El servidor no pudo completar la operación. Inténtalo de nuevo más tarde.');
  });

  it('error con cuerpo no JSON (p. ej. un proxy): mensaje genérico según el estado', async () => {
    const fetchImpl = vi.fn(async () => new Response('<html>Bad Gateway</html>', { status: 502 }));
    await expect(clientWith(fetchImpl).request('/api/x')).rejects.toMatchObject({ kind: 'http', status: 502, body: null });
  });

  it('2xx con cuerpo no JSON: error de formato', async () => {
    const fetchImpl = vi.fn(async () => new Response('<html></html>', { status: 200 }));
    await expect(clientWith(fetchImpl).request('/api/x')).rejects.toMatchObject({ kind: 'parse', status: 200 });
  });

  it('fallo de red (backend detenido o CORS): error de red con mensaje propio', async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    const error = await clientWith(fetchImpl).request('/api/health').catch((e) => e);
    expect(error).toMatchObject({ kind: 'network', status: null });
    expect(error.message).toBe('No se pudo conectar con el backend. Comprueba que está en ejecución.');
  });

  it('tiempo agotado: aborta la petición y devuelve un error timeout', async () => {
    const fetchImpl = vi.fn((url, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    await expect(clientWith(fetchImpl, { timeoutMs: 10 }).request('/api/health')).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('tiempo agotado durante la lectura del cuerpo: también es timeout', async () => {
    const fetchImpl = vi.fn(async (url, init) => ({
      ok: true,
      status: 200,
      text: () => new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
    }));
    await expect(clientWith(fetchImpl, { timeoutMs: 10 }).request('/api/health')).rejects.toMatchObject({ kind: 'timeout', status: 200 });
  });

  it('cancelación externa: propaga el AbortError, no lo convierte en error de red', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn((url, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    const pending = clientWith(fetchImpl).request('/api/health', { signal: controller.signal });
    controller.abort();
    const error = await pending.catch((e) => e);
    expect(error).not.toBeInstanceOf(ApiError);
    expect(error.name).toBe('AbortError');
  });

  it('sin URL base: error de configuración sin llamar a fetch', async () => {
    const fetchImpl = vi.fn();
    const client = createApiClient({ baseUrl: null, fetchImpl });
    await expect(client.request('/api/health')).rejects.toMatchObject({ kind: 'config' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('escrituras', () => {
  it('POST sin cuerpo: ni body ni Content-Type', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, {}));
    await clientWith(fetchImpl).request('/api/x', { method: 'POST' });
    const init = fetchImpl.mock.calls[0][1];
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({ Accept: 'application/json' });
  });

  it('el tiempo máximo de escritura cubre la cola (15 s) y la transacción (30 s) del backend', () => {
    expect(WRITE_TIMEOUT_MS).toBeGreaterThan(15000 + 30000);
  });

  it('una escritura usa WRITE_TIMEOUT_MS, no el tiempo de lectura', async () => {
    vi.useFakeTimers();
    try {
      let aborted = false;
      const fetchImpl = vi.fn((url, init) => new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => { aborted = true; reject(new DOMException('aborted', 'AbortError')); });
      }));
      const pending = clientWith(fetchImpl, { timeoutMs: 1000 }).request('/api/x', { method: 'PATCH', body: {} }).catch((e) => e);
      await vi.advanceTimersByTimeAsync(1000 + 1);
      expect(aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS);
      expect(await pending).toMatchObject({ kind: 'timeout', ambiguous: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('escritura sin respuesta: error ambiguo que pide comprobar el estado', async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    const error = await clientWith(fetchImpl).request('/api/x', { method: 'POST', body: {} }).catch((e) => e);
    expect(error).toMatchObject({ kind: 'network', ambiguous: true });
    expect(error.message).toMatch(/pudo haberse aplicado/);
  });

  it('una lectura sin respuesta no es ambigua', async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    await expect(clientWith(fetchImpl).request('/api/x')).rejects.toMatchObject({ kind: 'network', ambiguous: false });
  });

  it('413 del backend: su mensaje público', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(413, { status: 'error', message: 'El cuerpo de la solicitud es demasiado grande.' }));
    await expect(clientWith(fetchImpl).request('/api/elements', { method: 'POST', body: {} }))
      .rejects.toMatchObject({ status: 413, message: 'El cuerpo de la solicitud es demasiado grande.', ambiguous: false });
  });
});

describe('errorMessageFor', () => {
  it('mensajes predeterminados cuando el backend no envía uno', () => {
    expect(errorMessageFor(404, null)).toBe('Recurso no encontrado.');
    expect(errorMessageFor(400, {})).toBe('La solicitud no es válida.');
    expect(errorMessageFor(503, null)).toBe('El servicio no está disponible temporalmente. Inténtalo de nuevo.');
    expect(errorMessageFor(409, { message: '  ' })).toBe('No se pudo completar la solicitud.');
  });
});
