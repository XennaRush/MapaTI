import { generateOpaqueId } from './session-store.js';

/**
 * Transacciones de inicio de sesión OIDC pendientes, en memoria.
 *
 * Cada transacción guarda state, nonce, code_verifier (PKCE) y la ruta de
 * regreso. Se identifica con un id aleatorio que viaja en una cookie temporal
 * HttpOnly (vínculo con el navegador que inició el login). Caduca a los
 * 10 minutos y se consume una sola vez: `take` la elimina siempre.
 * Límite global para que el almacén no crezca sin control.
 */

export const LOGIN_TRANSACTION_TTL_MS = 10 * 60 * 1000;
export const LOGIN_TRANSACTION_MAX = 1000;

export class LoginTransactionLimitError extends Error {
  constructor() {
    super('Demasiados inicios de sesión pendientes.');
    this.name = 'LoginTransactionLimitError';
    this.status = 503;
  }
}

export class LoginTransactionStore {
  #items = new Map();
  #now;
  #ttlMs;
  #max;

  constructor({ now = () => Date.now(), ttlMs = LOGIN_TRANSACTION_TTL_MS, max = LOGIN_TRANSACTION_MAX } = {}) {
    this.#now = now;
    this.#ttlMs = ttlMs;
    this.#max = max;
  }

  /** @returns {string} id de la transacción (para la cookie temporal). */
  create({ state, nonce, codeVerifier, returnTo }) {
    if (this.#items.size >= this.#max) this.sweep();
    if (this.#items.size >= this.#max) throw new LoginTransactionLimitError();
    const id = generateOpaqueId();
    this.#items.set(id, { state, nonce, codeVerifier, returnTo, expiresAt: this.#now() + this.#ttlMs });
    return id;
  }

  /** Consume la transacción: la devuelve si existe y no caducó, y la elimina en cualquier caso. */
  take(id) {
    if (typeof id !== 'string') return null;
    const item = this.#items.get(id);
    this.#items.delete(id);
    if (!item || this.#now() >= item.expiresAt) return null;
    return { ...item };
  }

  sweep() {
    const now = this.#now();
    let removed = 0;
    for (const [id, item] of this.#items) {
      if (now >= item.expiresAt) {
        this.#items.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  get size() {
    return this.#items.size;
  }
}
