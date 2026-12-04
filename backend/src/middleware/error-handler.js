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

  const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;

  if (status >= 500) {
    console.error(`[error] ${req.method} ${req.originalUrl}: ${err.name}${err.code ? ` (${err.code})` : ''}`);
  }

  res.status(status).json({
    status: 'error',
    message: status >= 500 ? 'Error interno del servidor.' : err.message,
  });
}
