# API de auditoría (Audit Trail V1)

**Estado: implementada en el código y probada con dobles de Neo4j.** Las restricciones e índices de `AuditEvent` están definidos en `db:init`, pero **todavía no se han creado en AuraDB** (migración pendiente, no ejecutada en esta etapa).

Diseño: `docs/seguridad/audit-trail-architecture-v1.md`. Modelo: `docs/modelo-datos/modelo-grafo-v0.4.md` (§3, `AuditEvent`). Permisos: `docs/seguridad/permissions-matrix-v1.md`.

## 1. Qué se registra

Cada operación de escritura **confirmada** crea exactamente un `AuditEvent` con `outcome: "success"`, **en la misma transacción de Neo4j** que el cambio:

| Recurso | Acciones (`action`) | `resourceType` | `resourceId` |
|---|---|---|---|
| Elementos | `element.created`, `element.updated`, `element.deactivated`, `element.reactivated` | `Element` | UUID del elemento |
| Dependencias | `dependency.created`, `dependency.deleted` | `Dependency` | `<dependiente>:<requerido>` |
| Conexiones | `connection.created`, `connection.deleted` | `Connection` | los dos UUID ordenados, `<menor>:<mayor>` |
| Incidentes | `incident.created`, `incident.updated`, `incident.started`, `incident.resolved`, `incident.closed`, `incident.deleted`, `incident.assigned`, `incident.reassigned`, `incident.unassigned` | `Incident` | UUID del incidente |
| Técnicos | `technician.created`, `technician.updated`, `technician.deactivated`, `technician.reactivated` | `Technician` | UUID del técnico |
| Cuentas (script `users:create`) | `user.created` | `UserAccount` | UUID de la cuenta; `actorId: "system"` |

- `incident.assigned` frente a `incident.reassigned`: se decide dentro de la transacción según si el incidente ya tenía técnico.
- Un **intento de escritura denegado** (403 a un usuario autenticado) crea `authz.denied` con `outcome: "denied"` (§4).

**No se registran:** lecturas (`GET`), el análisis de impacto, la consulta de esta API, el refresco del nombre visible en el login, ni las respuestas 401, 400, 404 o 409.

## 2. Contenido de un evento

| Campo | Contenido |
|---|---|
| `id` | UUID v4 generado por el backend. |
| `actorId` | `UserAccount.id` de la sesión (leído de Neo4j en cada petición), o `"system"`. |
| `action` | Uno del catálogo cerrado (§1). |
| `resourceType` | Uno de `Element`, `Dependency`, `Connection`, `Incident`, `Technician`, `UserAccount`. |
| `resourceId` | Identificador del recurso. **Se omite** si no existe todavía (creación denegada) o no es válido: nunca se inventa. |
| `occurredAt` | `datetime()` de Neo4j (no lo aporta el cliente). |
| `outcome` | `success` o `denied`. |
| `requestId` | UUID de la petición (cabecera de respuesta `X-Request-Id`); se omite en el script. |

**Datos prohibidos** (no existen en el modelo y el registrador no los acepta): contraseñas, tokens, secretos, emails, descripciones, títulos, texto libre, cuerpos de petición ni contenido de formularios. `AuditEvent` **no tiene relaciones** con el grafo de infraestructura: `actorId` y `resourceId` son referencias escalares.

## 3. Garantías y límites

- **Misma transacción, fallo cerrado.** `runWrite(work, { audit })` (`backend/src/infrastructure/run-write.js`) ejecuta el cambio y el `MERGE` del evento en una única `executeWrite`. Si el evento no se puede escribir, si el servicio no declara evento o si el evento no es válido, la transacción entera se revierte y la operación falla. Una operación rechazada (404, 409…) no deja evento.
- **Reintentos del driver.** El id del evento se genera fuera de la función transaccional y el alta es un `MERGE` por id con `ON CREATE SET`: un reintento no duplica el evento.
- **Cola global.** Toda escritura auditada sigue pasando por la cola global de escritura (instancia única).
- **Actor explícito.** Los servicios solo escriben a través de `service.forActor({ actorId, requestId })`; una escritura sin actor falla.
- **Append-only por política de la aplicación.** El código solo crea y lee eventos: no hay ninguna consulta ni endpoint para modificarlos o eliminarlos. **No es una garantía técnica de inmutabilidad**: quien tenga credenciales de Neo4j puede alterarlos (`audit-trail-architecture-v1.md`, §4.1).

## 4. Intentos denegados (`authz.denied`)

Cuando `authorize(permiso)` deniega un método de escritura (`POST`, `PATCH`, `PUT`, `DELETE`) a un usuario autenticado:

1. La respuesta es siempre `403 { status: 'error', code: 'FORBIDDEN', message: 'No tiene permiso para realizar esta operación.' }`, decidida antes de leer el recurso.
2. Se registra `authz.denied` (`outcome: denied`) en **una transacción propia**, también por la cola global.
3. **Fallo abierto:** si ese registro falla, la respuesta sigue siendo 403 y solo se emite una advertencia técnica con el código del error (sin actor, recurso ni mensajes del driver).
4. `resourceId` sale solo de parámetros de ruta que sean UUID válidos; nunca del cuerpo.

Las lecturas denegadas (p. ej. `viewer` en `GET /api/audit-events`) responden 403 y no se registran.

## 5. `GET /api/audit-events`

Permiso: `audit:read` (solo `admin`). Exige sesión (401 sin ella). Solo lectura (`executeRead`).

### Parámetros (query)

| Parámetro | Valores | Por defecto |
|---|---|---|
| `page` | entero ≥ 1 | 1 |
| `limit` | 1–100 | 20 |
| `actorId` | UUID o `system` | — |
| `resourceType` | catálogo de §2 | — |
| `resourceId` | UUID o `<UUID>:<UUID>` | — |
| `outcome` | `success`, `denied` | — |
| `action` | catálogo de §1 | — |
| `from`, `to` | instante ISO 8601 con zona (`2026-12-08T10:00:00Z`, `…+01:00`); `from ≤ to` | — |

Un parámetro desconocido, repetido o fuera de catálogo responde **400**. Los ids se comparan en minúsculas.

### Respuesta 200

Orden: `occurredAt` descendente (a igualdad, `id` descendente).

```json
{
  "status": "ok",
  "data": [
    {
      "id": "c3d1…",
      "actor": { "id": "a1b2…", "displayName": "Ana Admin" },
      "action": "incident.resolved",
      "resourceType": "Incident",
      "resourceId": "9a1b…",
      "occurredAt": "2026-12-08T10:15:00.123Z",
      "outcome": "success",
      "requestId": "5e6f…"
    }
  ],
  "pagination": { "page": 1, "limit": 20, "total": 1, "totalPages": 1, "hasNextPage": false, "hasPreviousPage": false }
}
```

- `actor.displayName` procede de la `UserAccount` (`OPTIONAL MATCH`); es `null` para `system` o si la cuenta no existe. **Nunca se devuelve el email.**
- `resourceId` y `requestId` son `null` cuando el evento no los tiene.

### Errores

| Estado | Cuándo |
|---|---|
| 400 | Parámetros no válidos. |
| 401 | Sin sesión válida. |
| 403 | La cuenta no tiene `audit:read` (operator, viewer). |

## 6. Esquema (`npm run db:init`)

Aditivo e idempotente (`IF NOT EXISTS`), comprobado antes y después con `SHOW CONSTRAINTS` / `SHOW INDEXES`:

| Nombre | Tipo |
|---|---|
| `audit_event_id_unique` | Restricción de unicidad sobre `AuditEvent.id` |
| `audit_event_actor_id` | Índice RANGE sobre `actorId` |
| `audit_event_occurred_at` | Índice RANGE sobre `occurredAt` |
| `audit_event_resource` | Índice RANGE compuesto sobre `(resourceType, resourceId)` |

**Pendiente:** ejecutar `db:init` contra AuraDB (no se ha ejecutado en esta etapa).

## 7. Interfaz

Página `/audit` (solo con `audit:read`; enlace «Auditoría» en la navegación solo para `admin`): tabla con fecha, usuario, acción, recurso, id del recurso y resultado; filtros por usuario, acción, recurso, id, resultado y rango de fechas; paginación del backend. Ver `frontend.md`.
