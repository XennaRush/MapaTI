import { connectionResourceId, dependencyResourceId } from '../validation/audit.validation.js';
import { isUuid } from '../validation/element.validation.js';

/**
 * Recursos de los eventos `authz.denied` declarados en las rutas
 * (`authorize(permiso, { resource })`). El id sale SOLO de parámetros de la
 * ruta que sean UUID válidos; nunca del cuerpo. Si el recurso todavía no existe
 * (una creación) o el parámetro no es válido, no hay id: el evento lo omite.
 */
const param = (name) => (req) => (isUuid(req.params?.[name]) ? req.params[name].toLowerCase() : null);

export const byIdParam = (type, name = 'id') => Object.freeze({ type, id: param(name) });

/** Recurso sin id: creaciones (el UUID aún no existe). */
export const newResource = (type) => Object.freeze({ type });

export const dependencyByParams = Object.freeze({
  type: 'Dependency',
  id: (req) => {
    const dependent = param('id')(req);
    const required = param('requiredId')(req);
    return dependent && required ? dependencyResourceId(dependent, required) : null;
  },
});

export const connectionByParams = Object.freeze({
  type: 'Connection',
  id: (req) => {
    const element = param('id')(req);
    const other = param('otherId')(req);
    return element && other ? connectionResourceId(element, other) : null;
  },
});
