import { randomUUID } from 'node:crypto';

/**
 * Identificador de la petición: un UUID nuevo por petición, en `req.requestId`
 * y en la cabecera de respuesta `X-Request-Id`. Se guarda en los AuditEvent
 * para cruzarlos con los registros. No se acepta un id enviado por el cliente:
 * MapaTI todavía no se despliega detrás de un proxy que lo genere de confianza.
 */
export function requestId(req, res, next) {
  req.requestId = randomUUID();
  res.set('X-Request-Id', req.requestId);
  next();
}
