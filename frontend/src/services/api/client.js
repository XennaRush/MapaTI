/**
 * Cliente HTTP centralizado de la API de MapaTI.
 *
 * - Mismo origen: la aplicación usa la URL base '' (rutas relativas /api y
 *   /auth, servidas por el proxy de Vite o el proxy inverso). La sesión viaja
 *   en la cookie HttpOnly del backend (credentials: 'same-origin'); el cliente
 *   no maneja tokens. Las pruebas inyectan una URL base absoluta.
 * - Un 401 llama a `onUnauthorized` (sesión caducada o cuenta desactivada)
 *   antes de lanzar el ApiError. Un 403 llama a `onForbidden` (el rol pudo
 *   cambiar: la interfaz vuelve a pedir los permisos).
 * - JSON en ambos sentidos; 204 devuelve null.
 * - Todo fallo se convierte en ApiError con un mensaje apto para la interfaz:
 *   los 4xx usan el mensaje público del backend; los 5xx y los fallos de red,
 *   un mensaje propio. Nunca se muestra el texto de una excepción interna.
 */

export const DEFAULT_TIMEOUT_MS = 15000;

/**
 * Tiempo máximo de las escrituras. El backend puede tardar legítimamente hasta
 * 15 s en la cola de escritura (WRITE_QUEUE_TIMEOUT_MS) más 30 s de transacción
 * (NEO4J_WRITE_TRANSACTION_TIMEOUT_MS): un límite menor abandonaría escrituras
 * que el servidor todavía puede confirmar.
 */
export const WRITE_TIMEOUT_MS = 60000;

export const API_ERROR_KINDS = Object.freeze({
  CONFIG: 'config', // falta la URL base
  NETWORK: 'network', // sin respuesta: backend detenido, CORS, red
  TIMEOUT: 'timeout', // sin respuesta dentro del tiempo máximo
  HTTP: 'http', // respuesta con estado de error
  PARSE: 'parse', // respuesta que no es el JSON esperado
});

const MESSAGES = Object.freeze({
  config: 'La URL del backend no está configurada.',
  network: 'No se pudo conectar con el backend. Comprueba que está en ejecución.',
  timeout: 'El backend no respondió a tiempo. Inténtalo de nuevo.',
  writeTimeout: 'El backend no respondió a tiempo. La operación pudo haberse aplicado: comprueba el estado actual antes de repetirla.',
  writeNetwork: 'No se pudo completar la comunicación con el backend. Si la operación llegó a enviarse, pudo haberse aplicado: comprueba el estado actual antes de repetirla.',
  parse: 'El backend devolvió una respuesta inesperada.',
  server: 'El servidor no pudo completar la operación. Inténtalo de nuevo más tarde.',
  unavailable: 'El servicio no está disponible temporalmente. Inténtalo de nuevo.',
  notFound: 'Recurso no encontrado.',
  badRequest: 'La solicitud no es válida.',
  generic: 'No se pudo completar la solicitud.',
});

export class ApiError extends Error {
  /**
   * @param {object} init
   * @param {string} init.kind Uno de API_ERROR_KINDS.
   * @param {string} init.message Mensaje apto para mostrar.
   * @param {number|null} [init.status] Estado HTTP, si hubo respuesta.
   * @param {string|null} [init.code] Código público del backend (p. ej. WRITE_QUEUE_FULL).
   * @param {unknown} [init.body] Cuerpo JSON recibido (solo datos públicos del backend).
   * @param {boolean} [init.ambiguous] Escritura sin respuesta: no se sabe si el servidor la aplicó.
   */
  constructor({ kind, message, status = null, code = null, body = null, ambiguous = false }) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.code = code;
    this.body = body;
    this.ambiguous = ambiguous;
  }
}

/** Mensaje público para una respuesta de error. */
export function errorMessageFor(status, body) {
  const backendMessage = typeof body?.message === 'string' && body.message.trim() !== '' ? body.message : null;
  // Los 5xx (salvo 503, cuyos mensajes del backend son fijos y públicos) usan siempre el mensaje propio.
  if (status >= 500 && status !== 503) return MESSAGES.server;
  if (backendMessage) return backendMessage;
  if (status === 503) return MESSAGES.unavailable;
  if (status === 404) return MESSAGES.notFound;
  if (status === 400) return MESSAGES.badRequest;
  return MESSAGES.generic;
}

/**
 * Cadena de consulta con los parámetros definidos. Se omiten undefined, null
 * y cadenas vacías (el backend trata un valor vacío como ausente).
 */
export function buildQueryString(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.append(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

/**
 * @param {object} options
 * @param {string|null} options.baseUrl URL base sin barra final ('' = mismo origen), o null si no está configurada.
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.timeoutMs]
 * @param {(path: string) => void} [options.onUnauthorized] Se llama ante una respuesta 401.
 * @param {(path: string) => void} [options.onForbidden] Se llama ante una respuesta 403.
 */
export function createApiClient({ baseUrl, fetchImpl = (...args) => globalThis.fetch(...args), timeoutMs = DEFAULT_TIMEOUT_MS, onUnauthorized, onForbidden }) {
  /**
   * @param {string} path Ruta que empieza por /api.
   * @param {{ method?: string, query?: object, body?: unknown, signal?: AbortSignal, timeoutMs?: number }} [options]
   *   Las escrituras (todo método distinto de GET) usan WRITE_TIMEOUT_MS salvo que se indique otro.
   * @returns {Promise<any>} Cuerpo JSON, o null en 204.
   */
  async function request(path, { method = 'GET', query, body, signal, timeoutMs: requestTimeoutMs } = {}) {
    if (baseUrl === null || baseUrl === undefined) {
      throw new ApiError({ kind: API_ERROR_KINDS.CONFIG, message: MESSAGES.config });
    }

    const isWrite = method !== 'GET';
    const limitMs = requestTimeoutMs ?? (isWrite ? Math.max(timeoutMs, WRITE_TIMEOUT_MS) : timeoutMs);
    // Sin respuesta a una escritura no se sabe si el servidor la aplicó.
    const timeoutError = (status = null) => new ApiError(isWrite
      ? { kind: API_ERROR_KINDS.TIMEOUT, message: MESSAGES.writeTimeout, status, ambiguous: true }
      : { kind: API_ERROR_KINDS.TIMEOUT, message: MESSAGES.timeout, status });
    const networkError = (status = null) => new ApiError(isWrite
      ? { kind: API_ERROR_KINDS.NETWORK, message: MESSAGES.writeNetwork, status, ambiguous: true }
      : { kind: API_ERROR_KINDS.NETWORK, message: MESSAGES.network, status });

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, limitMs);
    const forwardAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', forwardAbort, { once: true });
    }

    const headers = { Accept: 'application/json' };
    const init = { method, headers, signal: controller.signal, credentials: 'same-origin' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    // El tiempo máximo cubre la respuesta completa: cabeceras y cuerpo.
    let response;
    let text = '';
    try {
      try {
        response = await fetchImpl(`${baseUrl}${path}${buildQueryString(query)}`, init);
      } catch (error) {
        if (timedOut) throw timeoutError();
        // Cancelación pedida por quien llama (p. ej. TanStack Query): se propaga tal cual.
        if (signal?.aborted) throw error;
        throw networkError();
      }

      if (response.status === 204) return null;

      try {
        text = await response.text();
      } catch (error) {
        if (timedOut) throw timeoutError(response.status);
        if (signal?.aborted) throw error;
        throw networkError(response.status);
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', forwardAbort);
    }

    // Sesión caducada o cuenta desactivada (también con un cuerpo que no sea JSON).
    if (response.status === 401) onUnauthorized?.(path);
    // Permiso denegado: quizá el rol cambió en el backend.
    if (response.status === 403) onForbidden?.(path);

    let parsed = null;
    if (text !== '') {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (!response.ok) {
          throw new ApiError({ kind: API_ERROR_KINDS.HTTP, status: response.status, message: errorMessageFor(response.status, null) });
        }
        throw new ApiError({ kind: API_ERROR_KINDS.PARSE, status: response.status, message: MESSAGES.parse });
      }
    }

    if (!response.ok) {
      throw new ApiError({
        kind: API_ERROR_KINDS.HTTP,
        status: response.status,
        code: typeof parsed?.code === 'string' ? parsed.code : null,
        message: errorMessageFor(response.status, parsed),
        body: parsed,
      });
    }
    return parsed;
  }

  return Object.freeze({ baseUrl, request });
}

/** Error de forma: la respuesta 2xx no tiene la estructura documentada. */
export function unexpectedResponse() {
  return new ApiError({ kind: API_ERROR_KINDS.PARSE, message: MESSAGES.parse });
}
