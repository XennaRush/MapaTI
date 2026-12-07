import { describe, expect, it } from 'vitest';

// Autoridad: el constructor real de la respuesta del backend y sus advertencias (solo se leen en esta prueba).
import { buildImpactData, IMPACT_WARNINGS as BACKEND_WARNINGS } from '../../../../backend/src/services/impact.service.js';
import { BASE_URL, createFetchMock, deferred, jsonResponse } from '../../test/utils.jsx';
import { createApiClient } from './client.js';
import { getImpact, IMPACT_WARNINGS } from './impact.js';

const F = '11111111-1111-4111-8111-111111111111';
const A = '22222222-2222-4222-8222-222222222222';
const B = '33333333-3333-4333-8333-333333333333';
const PATH = `/api/elements/${F}/impact`;

const affected = (id, name, depth) => ({ id, name, kind: 'server', depth, impactType: depth === 1 ? 'direct' : 'indirect' });
const ok = (data, warnings = []) => jsonResponse(200, { status: 'ok', data, warnings });

function clientWith(handler) {
  const fetchMock = createFetchMock({ [PATH]: handler });
  return { client: createApiClient({ baseUrl: BASE_URL, fetchImpl: fetchMock }), fetchMock };
}

describe('GET /api/elements/:id/impact', () => {
  it('resultado completo: devuelve los afectados en el orden del backend, con sus advertencias', async () => {
    const data = buildImpactData(F, { analyzed: true, affected: [affected(A, 'BD Clientes', 1), affected(B, 'Portal Web', 2)], truncated: false });
    const { client, fetchMock } = clientWith(() => ok(data));
    await expect(getImpact(client, F)).resolves.toEqual({ ...data, warnings: [] });
    const [request] = fetchMock.requests();
    expect(request.method).toBe('GET');
    expect(request.url.pathname).toBe(PATH);
    expect(request.url.search).toBe('');
    expect(request.body).toBeUndefined();
  });

  it('no reordena: conserva el orden recibido (depth, name, id)', async () => {
    const list = [affected(B, 'Zeta', 1), affected(A, 'Alfa', 2), affected('44444444-4444-4444-8444-444444444444', 'Alfa', 2)];
    const { client } = clientWith(() => ok(buildImpactData(F, { analyzed: true, affected: list, truncated: false })));
    expect((await getImpact(client, F)).affected.map((a) => a.id)).toEqual(list.map((a) => a.id));
  });

  it('resultado vacío: análisis ejecutado sin afectados', async () => {
    const { client } = clientWith(() => ok(buildImpactData(F, { analyzed: true, affected: [], truncated: false })));
    await expect(getImpact(client, F)).resolves.toMatchObject({ analyzed: true, affected: [], truncated: false });
  });

  it('resultado truncado: truncated true e IMPACT_TRUNCATED', async () => {
    const data = buildImpactData(F, { analyzed: true, affected: [affected(A, 'A', 1)], truncated: true });
    const { client } = clientWith(() => ok(data, [BACKEND_WARNINGS.IMPACT_TRUNCATED]));
    const result = await getImpact(client, F);
    expect(result.truncated).toBe(true);
    expect(result.warnings).toEqual([{ code: IMPACT_WARNINGS.TRUNCATED, message: BACKEND_WARNINGS.IMPACT_TRUNCATED.message }]);
  });

  it('elemento inactivo: analyzed false, affected vacío, truncated null y ELEMENT_INACTIVE', async () => {
    const data = buildImpactData(F, { analyzed: false, affected: [], truncated: null });
    const { client } = clientWith(() => ok(data, [BACKEND_WARNINGS.ELEMENT_INACTIVE]));
    await expect(getImpact(client, F)).resolves.toEqual({ ...data, warnings: [{ ...BACKEND_WARNINGS.ELEMENT_INACTIVE }] });
    expect(BACKEND_WARNINGS.ELEMENT_INACTIVE.code).toBe(IMPACT_WARNINGS.INACTIVE);
  });

  it('acepta el UUID en mayúsculas y lo pide en minúsculas', async () => {
    const { client, fetchMock } = clientWith(() => ok(buildImpactData(F, { analyzed: true, affected: [], truncated: false })));
    await getImpact(client, F.toUpperCase());
    expect(fetchMock.requests()[0].url.pathname).toBe(PATH);
  });

  it.each([
    [400, 'El identificador del elemento no es un UUID válido.', 'El identificador del elemento no es un UUID válido.'],
    [404, 'Elemento no encontrado.', 'Elemento no encontrado.'],
    [500, 'Error interno del servidor.', 'El servidor no pudo completar la operación. Inténtalo de nuevo más tarde.'],
  ])('error %i: mensaje público del cliente HTTP', async (status, backendMessage, shown) => {
    const { client } = clientWith(() => jsonResponse(status, { status: 'error', message: backendMessage }));
    await expect(getImpact(client, F)).rejects.toMatchObject({ kind: 'http', status, message: shown });
  });

  it('error de red: mensaje propio, sin detalles internos', async () => {
    const { client } = clientWith(() => { throw new TypeError('Failed to fetch: ECONNREFUSED 10.0.0.1'); });
    const error = await getImpact(client, F).catch((e) => e);
    expect(error).toMatchObject({ kind: 'network' });
    expect(error.message).not.toMatch(/ECONNREFUSED|10\.0\.0\.1/);
  });

  it('cancelación: la señal llega a fetch y la promesa se rechaza sin convertirse en error de red', async () => {
    const gate = deferred();
    let seen;
    const { client } = clientWith((url, init) => {
      seen = init.signal;
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        gate.promise.then(resolve);
      });
    });
    const controller = new AbortController();
    const pending = getImpact(client, F, { signal: controller.signal });
    controller.abort();
    const error = await pending.catch((e) => e);
    expect(seen.aborted).toBe(true);
    expect(error.name).toBe('AbortError');
  });

  describe('contrato inválido → error de forma (nunca datos)', () => {
    const base = () => buildImpactData(F, { analyzed: true, affected: [affected(A, 'A', 1), affected(B, 'B', 2)], truncated: false });
    it.each([
      ['sin data', () => ({ status: 'ok', warnings: [] })],
      ['sin warnings', () => ({ status: 'ok', data: base() })],
      ['advertencia sin mensaje', () => ({ status: 'ok', data: base(), warnings: [{ code: 'X' }] })],
      ['otro elementId', () => ({ status: 'ok', data: { ...base(), elementId: A }, warnings: [] })],
      ['analyzed no booleano', () => ({ status: 'ok', data: { ...base(), analyzed: 'true' }, warnings: [] })],
      ['affected no es lista', () => ({ status: 'ok', data: { ...base(), affected: {} }, warnings: [] })],
      ['depth fuera de rango', () => ({ status: 'ok', data: { ...base(), affected: [{ ...affected(A, 'A', 1), depth: 11, impactType: 'indirect' }] }, warnings: [] })],
      ['depth no entero', () => ({ status: 'ok', data: { ...base(), affected: [{ ...affected(B, 'B', 2), depth: 2.5 }] }, warnings: [] })],
      ['impactType incoherente', () => ({ status: 'ok', data: { ...base(), affected: [{ ...affected(A, 'A', 1), impactType: 'indirect' }] }, warnings: [] })],
      ['impactType desconocido', () => ({ status: 'ok', data: { ...base(), affected: [{ ...affected(B, 'B', 2), impactType: 'partial' }] }, warnings: [] })],
      ['afectado sin id', () => ({ status: 'ok', data: { ...base(), affected: [{ name: 'A', kind: 'server', depth: 1, impactType: 'direct' }] }, warnings: [] })],
      ['afectado repetido', () => ({ status: 'ok', data: { ...base(), affected: [affected(A, 'A', 1), affected(A, 'A', 1)] }, warnings: [] })],
      ['truncated null en un análisis ejecutado', () => ({ status: 'ok', data: { ...base(), truncated: null }, warnings: [] })],
      ['no analizado con afectados', () => ({ status: 'ok', data: { ...base(), analyzed: false, truncated: null }, warnings: [] })],
      ['no analizado con truncated booleano', () => ({ status: 'ok', data: { ...base(), analyzed: false, affected: [], truncated: false }, warnings: [] })],
      ['depthLimit ausente', () => ({ status: 'ok', data: { ...base(), depthLimit: undefined }, warnings: [] })],
    ])('%s', async (_name, body) => {
      const { client } = clientWith(() => jsonResponse(200, body()));
      await expect(getImpact(client, F)).rejects.toMatchObject({ kind: 'parse', message: 'El backend devolvió una respuesta inesperada.' });
    });
  });
});
