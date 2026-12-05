/**
 * Cola global de escritura (modelo de grafo v0.3, sección 6.9).
 *
 * Serializa todas las operaciones que modifican el grafo: en cada momento hay
 * como máximo UNA escritura en curso. Las lecturas no pasan por la cola.
 *
 * Dos tiempos distintos:
 * - Tiempo de espera en cola (queueTimeoutMs): desde que se encola la operación
 *   hasta que empieza a ejecutarse. Si se agota, la operación se rechaza con
 *   WriteQueueTimeoutError y NUNCA llega a ejecutarse.
 * - Tiempo de transacción (NEO4J_WRITE_TRANSACTION_TIMEOUT_MS): duración máxima
 *   de la transacción de Neo4j una vez iniciada. NO lo controla la cola: lo
 *   aplicará el driver (opción `timeout` de executeWrite). La cola nunca
 *   cancela ni abandona una operación que ya ha comenzado.
 *
 * Limitación: la cola es local al proceso. Garantiza la serialización solo
 * dentro de UNA instancia del backend; no coordina varias instancias ni
 * protege frente a escrituras hechas directamente en la base de datos.
 *
 * Uso previsto desde un servicio (aún no conectado):
 *
 *   validarPeticion(datos);                          // 1. Validación local, fuera de la cola.
 *   return writeQueue.enqueue(async () => {          // 2. Espera su turno.
 *     const session = getDriver().session({ database: getDatabaseName() });
 *     try {
 *       return await session.executeWrite(async (tx) => {
 *         // 3. Comprobaciones sobre el estado real del grafo.
 *         // 4. Escritura en la misma transacción.
 *       }, { timeout: NEO4J_WRITE_TRANSACTION_TIMEOUT_MS });
 *     } finally {
 *       await session.close();
 *     }
 *   });                                              // 5. La cola se libera sola.
 */

/** Concurrencia máxima: una única escritura a la vez (fija por diseño). */
export const WRITE_QUEUE_MAX_CONCURRENCY = 1;

/** Solicitudes en espera admitidas como máximo (sin contar la que se ejecuta). */
export const WRITE_QUEUE_MAX_PENDING = 50;

/** Tiempo máximo de espera en cola antes de comenzar, en milisegundos. */
export const WRITE_QUEUE_TIMEOUT_MS = 15_000;

/**
 * Tiempo máximo de una transacción de escritura de Neo4j, en milisegundos.
 * Lo usarán los servicios al llamar a executeWrite; la cola no lo aplica.
 */
export const NEO4J_WRITE_TRANSACTION_TIMEOUT_MS = 30_000;

/** Base común de los errores de la cola. */
export class WriteQueueError extends Error {
  constructor(message, code) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    // 503: el servicio está temporalmente saturado; el cliente puede reintentar.
    this.status = 503;
  }
}

/** La cola ha alcanzado el máximo de solicitudes en espera. */
export class WriteQueueFullError extends WriteQueueError {
  constructor() {
    super('El servidor está procesando demasiadas operaciones de escritura. Inténtelo más tarde.', 'WRITE_QUEUE_FULL');
  }
}

/** La operación agotó su tiempo de espera en cola antes de comenzar. */
export class WriteQueueTimeoutError extends WriteQueueError {
  constructor() {
    super('La operación de escritura no pudo iniciarse a tiempo. Inténtelo más tarde.', 'WRITE_QUEUE_TIMEOUT');
  }
}

function assertPositiveInteger(value, name) {
  if (!Number.isInteger(value) || value < 1) {
    throw new TypeError(`${name} debe ser un entero positivo.`);
  }
}

export class WriteQueue {
  #maxPending;
  #queueTimeoutMs;
  /** Entradas en espera, en orden FIFO. */
  #waiting = [];
  #active = 0;
  #completed = 0;
  #failed = 0;
  #rejectedFull = 0;
  #rejectedTimeout = 0;

  /**
   * @param {object} [options]
   * @param {number} [options.maxPending] Máximo de solicitudes en espera.
   * @param {number} [options.queueTimeoutMs] Tiempo máximo de espera antes de comenzar.
   */
  constructor({ maxPending = WRITE_QUEUE_MAX_PENDING, queueTimeoutMs = WRITE_QUEUE_TIMEOUT_MS } = {}) {
    assertPositiveInteger(maxPending, 'maxPending');
    assertPositiveInteger(queueTimeoutMs, 'queueTimeoutMs');
    this.#maxPending = maxPending;
    this.#queueTimeoutMs = queueTimeoutMs;
  }

  /**
   * Encola una operación asíncrona y devuelve una promesa con su resultado.
   * Si la operación falla, la promesa se rechaza con el mismo error.
   *
   * @template T
   * @param {() => Promise<T> | T} operation
   * @returns {Promise<T>}
   * @throws {WriteQueueFullError} (como rechazo) si la cola está llena.
   * @throws {WriteQueueTimeoutError} (como rechazo) si no comienza a tiempo.
   */
  enqueue(operation) {
    if (typeof operation !== 'function') {
      return Promise.reject(new TypeError('La operación encolada debe ser una función.'));
    }

    // Hay hueco y nadie espera: se ejecuta de inmediato, sin ocupar lugar de espera.
    if (this.#active < WRITE_QUEUE_MAX_CONCURRENCY && this.#waiting.length === 0) {
      return new Promise((resolve, reject) => {
        this.#run({ operation, resolve, reject });
      });
    }

    if (this.#waiting.length >= this.#maxPending) {
      this.#rejectedFull += 1;
      return Promise.reject(new WriteQueueFullError());
    }

    return new Promise((resolve, reject) => {
      const entry = { operation, resolve, reject, timer: null };
      entry.timer = setTimeout(() => this.#expire(entry), this.#queueTimeoutMs);
      this.#waiting.push(entry);
    });
  }

  /** Estado básico de la cola (sin datos de las operaciones). */
  getStats() {
    return {
      active: this.#active,
      pending: this.#waiting.length,
      maxConcurrency: WRITE_QUEUE_MAX_CONCURRENCY,
      maxPending: this.#maxPending,
      queueTimeoutMs: this.#queueTimeoutMs,
      completed: this.#completed,
      failed: this.#failed,
      rejectedFull: this.#rejectedFull,
      rejectedTimeout: this.#rejectedTimeout,
    };
  }

  /** Expira una entrada que sigue en espera: se retira y nunca se ejecuta. */
  #expire(entry) {
    const index = this.#waiting.indexOf(entry);
    if (index === -1) return; // Ya salió de la espera: no se toca.
    this.#waiting.splice(index, 1);
    this.#rejectedTimeout += 1;
    entry.reject(new WriteQueueTimeoutError());
  }

  async #run(entry) {
    this.#active += 1;
    try {
      // Promise.resolve().then(...) convierte también los errores síncronos en rechazos.
      const result = await Promise.resolve().then(entry.operation);
      this.#completed += 1;
      entry.resolve(result);
    } catch (error) {
      this.#failed += 1;
      entry.reject(error);
    } finally {
      // La cola se libera siempre, haya terminado bien o mal.
      this.#active -= 1;
      this.#next();
    }
  }

  #next() {
    if (this.#active >= WRITE_QUEUE_MAX_CONCURRENCY) return;
    const entry = this.#waiting.shift();
    if (!entry) return;
    // Desde aquí la espera terminó: el tiempo de cola deja de contar.
    clearTimeout(entry.timer);
    this.#run(entry);
  }
}

/** Instancia única y compartida por todo el proceso del backend. */
export const writeQueue = new WriteQueue();
