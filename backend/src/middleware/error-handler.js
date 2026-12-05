import { WriteQueueError } from '../infrastructure/write-queue.js';

/**
 * Mensajes públicos de los errores de la cola global de escritura, por código.
 * El estado HTTP (503) y el código los aporta la propia clase de error.
 */
const WRITE_QUEUE_MESSAGES = Object.freeze({
  WRITE_QUEUE_FULL: 'El sistema está procesando demasiadas operaciones. Inténtelo nuevamente.',
  WRITE_QUEUE_TIMEOUT: 'La operación no pudo comenzar dentro del tiempo permitido.',
});
const WRITE_QUEUE_DEFAULT_MESSAGE = 'El servicio de escritura no está disponible temporalmente. Inténtelo nuevamente.';

/**
 * Responde 404 a cualquier ruta no registrada.
 */
export function notFoundHandler(req, res) {
  res.status(404).json({ status: 'error', message: 'Recurso no encontrado.' });
}

/**
 * Manejador centralizado de errores.
 * No expone detalles internos ni trazas al cliente.
 */
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  // Errores de cliente generados por body-parser (JSON inválido, cuerpo demasiado grande).
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ status: 'error', message: 'El cuerpo JSON no es válido.' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ status: 'error', message: 'El cuerpo de la solicitud es demasiado grande.' });
  }

  // Saturación de la cola global de escritura: 503 esperado, no un error interno.
  // Solo se envían el código y un mensaje público fijo.
  if (err instanceof WriteQueueError) {
    return res.status(err.status).json({
      status: 'error',
      code: err.code,
      message: WRITE_QUEUE_MESSAGES[err.code] ?? WRITE_QUEUE_DEFAULT_MESSAGE,
    });
  }

  const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;

  if (status >= 500) {
    console.error(`[error] ${req.method} ${req.originalUrl}: ${err.name}${err.code ? ` (${err.code})` : ''}`);
  }

  res.status(status).json({
    status: 'error',
    message: status >= 500 ? 'Error interno del servidor.' : err.message,
  });
}
