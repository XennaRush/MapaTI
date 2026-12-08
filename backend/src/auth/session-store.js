import { randomBytes } from 'node:crypto';

/**
 * Almacén de sesiones en memoria del proceso (D-4, solo piloto académico).
 *
 * - Una sola instancia del backend: reiniciar el proceso invalida todas las
 *   sesiones. No hay almacenamiento distribuido ni persistente.
 * - La sesión guarda SOLO datos internos: id, userAccountId, createdAt,
 *   lastActivityAt y expiresAt (caducidad absoluta). Nunca tokens del proveedor.
 * - El identificador es aleatorio (256 bits, base64url). No se escribe en
 *   registros ni en respuestas JSON: solo viaja en la cookie HttpOnly.
 * - Caducidad por inactividad (30 min) y absoluta (12 h), comprobadas en cada
 *   lectura y, además, en una limpieza periódica.
 * - Límite por cuenta (al superarlo se descarta la sesión más antigua de esa
 *   cuenta) y límite global (al alcanzarlo se rechaza la sesión nueva).
 */

export const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
export const SESSION_ABSOLUTE_TIMEOUT_MS = 12 * 60 * 60 * 1000;
export const SESSION_MAX_PER_ACCOUNT = 5;
export const SESSION_MAX_TOTAL = 10_000;
export const SESSION_CLEANUP_INTERVAL_MS = 60 * 1000;

/** Se alcanzó el máximo global de sesiones: no se puede iniciar otra ahora. */
export class SessionLimitError extends Error {
  constructor() {
    super('Se alcanzó el número máximo de sesiones activas.');
    this.name = 'SessionLimitError';
    this.status = 503;
  }
}

/** Identificador aleatorio de 256 bits, apto para cookie (base64url). */
export function generateOpaqueId() {
  return randomBytes(32).toString('base64url');
}

export class SessionStore {
  #sessions = new Map();
  #now;
  #idleTimeoutMs;
  #absoluteTimeoutMs;
  #maxPerAccount;
  #maxTotal;
  #cleanupIntervalMs;
  #timer = null;

  constructor({
    now = () => Date.now(),
    idleTimeoutMs = SESSION_IDLE_TIMEOUT_MS,
    absoluteTimeoutMs = SESSION_ABSOLUTE_TIMEOUT_MS,
    maxPerAccount = SESSION_MAX_PER_ACCOUNT,
    maxTotal = SESSION_MAX_TOTAL,
    cleanupIntervalMs = SESSION_CLEANUP_INTERVAL_MS,
  } = {}) {
    this.#now = now;
    this.#idleTimeoutMs = idleTimeoutMs;
    this.#absoluteTimeoutMs = absoluteTimeoutMs;
    this.#maxPerAccount = maxPerAccount;
    this.#maxTotal = maxTotal;
    this.#cleanupIntervalMs = cleanupIntervalMs;
  }

  /**
   * Crea una sesión nueva para la cuenta. Antes, retira las caducadas y aplica
   * los límites.
   * @throws {SessionLimitError} si se alcanzó el máximo global.
   */
  create(userAccountId) {
    if (typeof userAccountId !== 'string' || userAccountId === '') {
      throw new TypeError('create requiere el id de la cuenta.');
    }
    const now = this.#now();
    if (this.#sessions.size >= this.#maxTotal) this.sweep();
    if (this.#sessions.size >= this.#maxTotal) throw new SessionLimitError();

    const own = [...this.#sessions.values()]
      .filter((s) => s.userAccountId === userAccountId)
      .sort((a, b) => a.createdAt - b.createdAt);
    for (let i = 0; i <= own.length - this.#maxPerAccount; i += 1) {
      this.#sessions.delete(own[i].id);
    }

    const session = { id: generateOpaqueId(), userAccountId, createdAt: now, lastActivityAt: now, expiresAt: now + this.#absoluteTimeoutMs };
    this.#sessions.set(session.id, session);
    return { ...session };
  }

  /** Sesión vigente (copia) o null. Una sesión caducada se elimina al consultarla. */
  get(id) {
    if (typeof id !== 'string') return null;
    const session = this.#sessions.get(id);
    if (!session) return null;
    if (this.#isExpired(session, this.#now())) {
      this.#sessions.delete(id);
      return null;
    }
    return { ...session };
  }

  /** Registra actividad (caducidad deslizante por inactividad). No amplía la caducidad absoluta. */
  touch(id) {
    const session = this.#sessions.get(id);
    if (session && !this.#isExpired(session, this.#now())) session.lastActivityAt = this.#now();
  }

  destroy(id) {
    return typeof id === 'string' && this.#sessions.delete(id);
  }

  /** Elimina las sesiones caducadas; devuelve cuántas retiró. */
  sweep() {
    const now = this.#now();
    let removed = 0;
    for (const [id, session] of this.#sessions) {
      if (this.#isExpired(session, now)) {
        this.#sessions.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  get size() {
    return this.#sessions.size;
  }

  /** Limpieza periódica. El temporizador no mantiene vivo el proceso (unref). */
  startCleanup() {
    if (this.#timer) return;
    this.#timer = setInterval(() => this.sweep(), this.#cleanupIntervalMs);
    this.#timer.unref?.();
  }

  stopCleanup() {
    clearInterval(this.#timer);
    this.#timer = null;
  }

  #isExpired(session, now) {
    return now >= session.expiresAt || now - session.lastActivityAt >= this.#idleTimeoutMs;
  }
}
