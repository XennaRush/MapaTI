import { requireAuditContext } from '../infrastructure/run-write.js';

/**
 * Actor explícito de las escrituras auditadas (audit-trail-architecture-v1.md,
 * §7: «el actor llega hasta el servicio como parámetro explícito, no como
 * variable global»).
 *
 * `bindActor(reads, writes)` construye la interfaz pública de un servicio:
 * - Las lecturas se usan directamente.
 * - Las escrituras (`(context, ...args) => Promise`) solo están disponibles a
 *   través de `service.forActor({ actorId, requestId })`, que devuelve una
 *   copia del servicio con el contexto fijado.
 * - Llamar a una escritura sin actor falla (fallo cerrado): no puede existir
 *   una escritura del dominio sin su evento de auditoría.
 */
export function bindActor(reads, writes) {
  const unbound = Object.fromEntries(
    Object.keys(writes).map((name) => [name, async () => { throw new Error(`Escritura ${name} sin actor de auditoría.`); }]),
  );

  function forActor(context) {
    const bound = requireAuditContext(context);
    const boundWrites = Object.fromEntries(
      Object.entries(writes).map(([name, fn]) => [name, (...args) => fn(bound, ...args)]),
    );
    return Object.freeze({ ...reads, ...boundWrites, forActor });
  }

  return Object.freeze({ ...reads, ...unbound, forActor });
}

/** Contexto de auditoría de una petición autenticada: req.user (de Neo4j) y req.requestId. */
export function actorOf(req) {
  return { actorId: req.user?.id, requestId: req.requestId };
}
