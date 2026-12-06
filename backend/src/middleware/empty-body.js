import { ValidationError } from '../errors/http-errors.js';
import { EMPTY_BODY_MESSAGE } from '../validation/element.validation.js';

/**
 * Indica si la petición trae contenido en el cuerpo, solo a partir de las
 * cabeceras (no lee el stream):
 * - Transfer-Encoding presente: hay cuerpo de longitud desconocida.
 * - Content-Length mayor que 0.
 * Sin ninguna de las dos, o con Content-Length: 0, no hay contenido. Node ya
 * rechaza las peticiones con un Content-Length mal formado o con ambas cabeceras.
 */
export function hasRequestContent(req) {
  if (req.headers['transfer-encoding'] !== undefined) return true;
  const length = req.headers['content-length'];
  return length !== undefined && Number(length) > 0;
}

/**
 * Para operaciones sin datos de entrada (desactivar, reactivar): rechaza con
 * 400 cualquier cuerpo con contenido que no sea JSON.
 *
 * express.json() solo procesa los cuerpos `application/json` (el mismo criterio
 * que `req.is('application/json')`); los demás llegan con req.body undefined y
 * no se distinguirían de una petición sin cuerpo. El contenido JSON ya
 * procesado lo valida después el servicio (validateEmptyBody: solo `{}`).
 * No consume el stream: el cuerpo no leído lo descarta Node al responder.
 */
export function rejectNonJsonBody(req, res, next) {
  if (hasRequestContent(req) && !req.is('application/json')) {
    next(new ValidationError(EMPTY_BODY_MESSAGE));
    return;
  }
  next();
}
