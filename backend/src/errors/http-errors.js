/**
 * Errores de aplicación con estado HTTP.
 *
 * El middleware centralizado (middleware/error-handler.js) usa `status` y, para
 * los errores 4xx, devuelve `message` al cliente. Por eso los mensajes de estas
 * clases deben ser siempre públicos y no contener datos internos.
 */
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = new.target.name;
    this.status = status;
  }
}

/** Datos de la petición incorrectos (400). */
export class ValidationError extends HttpError {
  constructor(message) {
    super(400, message);
  }
}

/** Recurso inexistente (404). */
export class NotFoundError extends HttpError {
  constructor(message) {
    super(404, message);
  }
}

/** La operación no es compatible con el estado actual del recurso (409). */
export class ConflictError extends HttpError {
  constructor(message) {
    super(409, message);
  }
}
