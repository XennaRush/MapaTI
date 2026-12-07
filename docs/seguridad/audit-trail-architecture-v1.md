# Arquitectura del registro de auditoría V1

**Estado: diseño, pendiente de aprobación.** No implementado. Requiere el modelo v0.4 (`propuesta-modelo-v0.4.md`) para la opción recomendada.

Convenciones: **H** hecho verificado · **I** inferencia · **R** recomendación.

## 1. Preguntas que debe responder

¿Quién? (cuenta y rol en ese momento) · ¿Qué? (acción) · ¿Cuándo? (instante del servidor) · ¿Sobre qué? (tipo e id del recurso) · ¿Resultado? (éxito, denegado, error) · ¿Qué cambió? (campos, antes/después de los no sensibles) · ¿Desde dónde? (id de petición, IP truncada, agente de usuario resumido).

## 2. Eventos

| Familia | Acciones (`action`) | Origen |
|---|---|---|
| Sesión | `auth.login`, `auth.logout`, `auth.session_expired`, `auth.denied` (cuenta inexistente o desactivada) | Backend (callback y logout). Los intentos fallidos de contraseña quedan en el registro del IdP, no en MapaTI. |
| Cuentas | `user.invited`, `user.activated`, `user.role_changed`, `user.disabled`, `user.reactivated`, `user.sessions_revoked`, `user.technician_linked`, `user.technician_unlinked`, `admin.bootstrap`, `admin.recovery` | Administración de usuarios y scripts |
| Elementos | `element.created`, `element.updated`, `element.deactivated`, `element.reactivated` | Servicios actuales |
| Relaciones | `dependency.created`, `dependency.deleted`, `connection.created`, `connection.deleted` | Servicios actuales |
| Incidentes | `incident.created`, `incident.updated`, `incident.deleted`, `incident.started`, `incident.resolved`, `incident.closed`, `incident.assigned`, `incident.reassigned`, `incident.unassigned` | Servicios actuales |
| Técnicos | `technician.created`, `technician.updated`, `technician.deactivated`, `technician.reactivated` | Servicios actuales |
| Autorización | `authz.denied` (403) | Middleware `authorize` |

No se auditan las lecturas en V1 (volumen alto, poco valor) salvo las de administración (`GET /api/admin/audit…` deja `audit.queried`). Ampliable si se exige trazar el acceso a datos personales.

## 3. Estructura del evento

```json
{
  "id": "uuid",
  "at": "2026-12-07T10:00:00.000Z",
  "action": "incident.reassigned",
  "outcome": "success",
  "actorAccountId": "uuid",
  "actorRole": "operator",
  "resourceType": "Incident",
  "resourceId": "uuid",
  "relatedIds": ["<technicianId anterior>", "<technicianId nuevo>"],
  "changes": [{ "field": "technician", "before": "uuid", "after": "uuid" }],
  "requestId": "uuid",
  "clientIp": "203.0.113.0/24",
  "userAgentFamily": "Firefox 140",
  "schemaVersion": 1
}
```

`outcome`: `success`, `denied`, `failed`. `changes` es una lista de campos cambiados.

## 4. Persistencia: alternativas

| Criterio | Nodos en Neo4j (etiqueta aislada) | BD relacional separada | Plataforma externa | Registros estructurados |
|---|---|---|---|---|
| Atomicidad con el cambio | **Sí**: misma transacción `executeWrite` que el cambio (I) | No (dos sistemas: o 2PC o un patrón *outbox*) | No | No |
| Integridad / inmutabilidad | Por convención: la aplicación nunca actualiza ni borra; el usuario de BD podría hacerlo (sin RBAC de grano fino fuera de Business Critical, ver `threat-model-v1.md` T-19) | Igual, más permisos de BD separados | Alta (sistemas *append-only*) | Baja-media (depende del destino) |
| Consultas | Cypher por recurso, actor y fecha (con índices) | SQL | Buenas | Pobres sin otra herramienta |
| Coste | Ninguno adicional (crece el almacenamiento de Aura) | Otra BD que operar | Suscripción | Bajo |
| Operación | Ninguna nueva | Copias, actualizaciones | Ninguna | Rotación, retención |
| Recuperación | Va en los snapshots de Aura con el resto | Copias propias | Del proveedor | Del destino |
| Rendimiento | +1 `CREATE` por escritura, en la cola global (I: coste pequeño frente a las consultas actuales) | Escritura extra fuera de la cola | Llamada de red | Despreciable |
| Cola de escrituras | **Compatible**: va dentro de `runWrite` | Fuera de la cola | Fuera | Fuera |
| Modelo de datos | Necesita **v0.4** (nueva etiqueta) | No | No | No |

**Recomendación (R, decisión D-8): eventos `AuditEvent` en Neo4j, escritos en la misma transacción que el cambio, más una copia en registros estructurados** (stdout del proceso, con retención del alojamiento) para alertas y para los eventos que no tienen transacción (`auth.*`, `authz.denied`).

Por qué: es la única opción que garantiza «hay evento ⇔ el cambio se confirmó», también en escrituras ambiguas (si la transacción se reintenta o se revierte, el evento se reintenta o se revierte con ella), sin nueva infraestructura y respetando la cola global. Evolución: si los requisitos de inmutabilidad o retención crecen, exportar periódicamente (o en tiempo real desde los registros estructurados) a un almacén *append-only* externo; el formato del evento ya es independiente de Neo4j.

Reglas para no contaminar el modelo:

- `AuditEvent` **no tiene relaciones** con `Element`, `Incident` ni `Technician`: guarda `resourceType` y `resourceId` como propiedades. Así no afecta al análisis de impacto ni a las consultas del dominio, y un recurso eliminado conserva su historial.
- Ninguna consulta del dominio (`MATCH (e:Element)`, etc.) puede verse afectada: etiqueta distinta.
- Restricciones e índices propuestos en `propuesta-modelo-v0.4.md`.

## 5. Qué nunca se registra

- Contraseñas, códigos MFA, tokens, cookies, cabecera `Authorization`, secretos de configuración, el `client_secret` del IdP.
- **Emails**: solo en eventos de cuentas donde el email es el propio objeto (invitación); en el resto, ids. En `changes` de técnicos, el email se registra como `"email": "changed"`, sin valores.
- **Texto libre** (`description` de elementos e incidentes, `title` en eliminaciones): se registra que cambió y su longitud, no el contenido. Motivo: puede contener datos personales o secretos pegados (ver `threat-model-v1.md`, §3).
- IP completa: se trunca (/24 IPv4, /48 IPv6) en el evento persistente; la completa solo en registros con retención corta (decisión D-9).
- En `incident.deleted` se guarda una copia de los campos **no sensibles** del incidente (id, gravedad, estado, `reportedAt`, elemento y técnico) para que la eliminación física no borre la evidencia.

## 6. Si la auditoría falla durante una operación

Es un compromiso explícito entre **garantía de auditoría** y **disponibilidad**:

| Tipo de evento | Política | Consecuencia |
|---|---|---|
| Escrituras del dominio y de cuentas (en Neo4j, misma transacción) | **Fallo cerrado**: si el `CREATE` del evento falla, la transacción entera falla y el cliente recibe el error habitual (500 genérico o la ambigüedad ya documentada). | No existe un cambio sin evento. Coste: un fallo de la auditoría impide escribir. Como el evento está en la misma BD y transacción, solo falla si falla la propia escritura del dominio, así que el riesgo añadido de indisponibilidad es pequeño (I). |
| Eventos sin transacción (`auth.*`, `authz.denied`) | **Fallo abierto con alarma**: la operación continúa y se escribe un registro de error crítico. | Puede faltar un evento de inicio de sesión si falla la escritura; queda el registro del IdP como fuente secundaria. |
| Copia en registros estructurados | Mejor esfuerzo | No bloquea nada. |

Esta asimetría se acepta porque bloquear el inicio de sesión por un fallo del registro dejaría el sistema sin acceso, mientras que los cambios del grafo son los que deben tener responsable.

## 7. Integración con el código actual (diseño)

- `runWrite(work, { audit })`: el servicio pasa al ayudante común la descripción del evento; `runWrite` añade el `CREATE (:AuditEvent …)` dentro de la misma función de transacción, después de la escritura del dominio y **solo si** esta produjo cambios (p. ej. una desasignación de un incidente sin técnico, que hoy es idempotente, no genera evento o genera `outcome: noop`; decisión de implementación).
- El actor llega desde `req.auth` hasta el servicio como parámetro explícito (`actor`), no como variable global: los servicios siguen siendo funciones probables con dependencias inyectadas.
- `requestId`: middleware que genera un UUID por petición (o acepta uno válido del proxy) y lo devuelve en `X-Request-Id`; también aparece en los registros de error.
- Consulta: `GET /api/admin/audit?resourceType&resourceId&actorAccountId&from&to&page&limit` (`audit:read`), orden por `at` desc, `id`.

## 8. Retención

R (decisión D-9): eventos persistentes 1 año en el piloto; registros estructurados 30 días. Purga mediante un script de mantenimiento que pasa por la cola global (es una escritura), ejecutado manualmente o programado, y que deja a su vez un evento `audit.purged`.
