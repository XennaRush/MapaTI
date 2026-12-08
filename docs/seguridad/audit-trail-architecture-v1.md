# Arquitectura del registro de auditoría V1

**Estado: implementado en el código (Audit Trail V1)** con la opción recomendada (§4: Neo4j, misma transacción), probado con dobles de Neo4j. **Pendiente:** crear la restricción y los índices de `AuditEvent` en AuraDB (`db:init`, no ejecutado). Contrato de la API y garantías reales: `docs/arquitectura/api-audit.md`. Lo implementado y sus desviaciones respecto a este diseño están en §9; el resto del documento se conserva como diseño de referencia.

**Alcance académico**: eventos `AuditEvent` en Neo4j en la misma transacción que la escritura (§4), fallo cerrado (§6), evento mínimo (§3) y consulta básica (§7). Quedan como **mejoras futuras**: eventos de sesión persistidos, campos ampliados, exportación externa inmutable (§4.1), SIEM y retención con purga (§8).

Convenciones: **H** hecho verificado · **I** inferencia · **R** recomendación.

## 1. Preguntas que debe responder

¿Quién? (cuenta y rol en ese momento) · ¿Qué? (acción) · ¿Cuándo? (instante del servidor) · ¿Sobre qué? (tipo e id del recurso) · ¿Resultado? (éxito, denegado, error) · ¿Qué cambió? (campos, antes/después de los no sensibles) · ¿Desde dónde? (id de petición, IP truncada, agente de usuario resumido).

## 2. Eventos

| Familia | Acciones (`action`) | Origen |
|---|---|---|
| Sesión (mejora futura; en el alcance académico solo en registros del proceso) | `auth.login`, `auth.logout`, `auth.session_expired`, `auth.denied` (cuenta inexistente o desactivada) | Backend (callback y logout). Los intentos fallidos de contraseña quedan en el registro del IdP, no en MapaTI. |
| Cuentas | Alcance académico (script de cuentas, `actorId = system`): `user.created`, `user.role_changed`, `user.deactivated`, `user.reactivated`, `user.technician_linked`, `user.technician_unlinked`. Mejora futura: `user.invited`, `user.sessions_revoked`, `admin.recovery` | Script de cuentas; interfaz de administración en el futuro |
| Elementos | `element.created`, `element.updated`, `element.deactivated`, `element.reactivated` | Servicios actuales |
| Relaciones | `dependency.created`, `dependency.deleted`, `connection.created`, `connection.deleted` | Servicios actuales |
| Incidentes | `incident.created`, `incident.updated`, `incident.deleted`, `incident.started`, `incident.resolved`, `incident.closed`, `incident.assigned`, `incident.reassigned`, `incident.unassigned` | Servicios actuales |
| Técnicos | `technician.created`, `technician.updated`, `technician.deactivated`, `technician.reactivated` | Servicios actuales |
| Autorización | `authz.denied` (403 en endpoints de escritura; `outcome: denied`) | Middleware `authorize` |

No se auditan las lecturas en V1 (volumen alto, poco valor) salvo las de administración (`GET /api/admin/audit…` deja `audit.queried`). Ampliable si se exige trazar el acceso a datos personales.

## 3. Estructura del evento

Alcance académico: las propiedades mínimas de `propuesta-modelo-v0.4.md`, §3.

```json
{
  "id": "uuid",
  "actorId": "uuid de UserAccount (o \"system\" en el script de cuentas)",
  "action": "incident.reassigned",
  "resourceType": "Incident",
  "resourceId": "uuid",
  "occurredAt": "2026-12-07T10:00:00.000Z",
  "outcome": "success",
  "requestId": "uuid"
}
```

`outcome`: `success` (operación confirmada) o `denied` (escritura rechazada con 403). Campos ampliados de referencia, **mejora futura**: `actorRole`, `relatedIds`, `changes` (campos cambiados, antes/después de los no sensibles), IP truncada, familia del agente de usuario, `schemaVersion`.

## 4. Persistencia: alternativas

| Criterio | Nodos en Neo4j (etiqueta aislada) | BD relacional separada | Plataforma externa | Registros estructurados |
|---|---|---|---|---|
| Atomicidad con el cambio | **Sí**: misma transacción `executeWrite` que el cambio (I) | No (dos sistemas: o 2PC o un patrón *outbox*) | No | No |
| Protección frente a manipulación | **Append-only solo por política de la aplicación**: MapaTI no ofrece ninguna operación que actualice o borre eventos (salvo la purga). Quien tenga las credenciales de Neo4j o acceso de administración a Aura puede modificarlos o borrarlos (sin RBAC de grano fino fuera de Business Critical, ver `threat-model-v1.md` T-19) | Igual, con permisos de BD separados que pueden reducir quién escribe | Alta solo si el destino ofrece retención inmutable de verdad | Baja-media (depende del destino) |
| Consultas | Cypher por recurso, actor y fecha (con índices) | SQL | Buenas | Pobres sin otra herramienta |
| Coste | Ninguno adicional (crece el almacenamiento de Aura) | Otra BD que operar | Suscripción | Bajo |
| Operación | Ninguna nueva | Copias, actualizaciones | Ninguna | Rotación, retención |
| Recuperación | Va en los snapshots de Aura con el resto | Copias propias | Del proveedor | Del destino |
| Rendimiento | +1 `CREATE` por escritura, en la cola global (I: coste pequeño frente a las consultas actuales) | Escritura extra fuera de la cola | Llamada de red | Despreciable |
| Cola de escrituras | **Compatible**: va dentro de `runWrite` | Fuera de la cola | Fuera | Fuera |
| Modelo de datos | Necesita **v0.4** (nueva etiqueta) | No | No | No |

**Recomendación (R, decisión D-8): eventos `AuditEvent` en Neo4j, escritos en la misma transacción que el cambio, más una copia en registros estructurados** (stdout del proceso, con retención del alojamiento) para alertas y para los eventos que no tienen transacción (`auth.*`, `authz.denied`).

Por qué: es la única opción que garantiza «hay evento ⇔ el cambio se confirmó», también en escrituras ambiguas (si la transacción se reintenta o se revierte, el evento se reintenta o se revierte con ella), sin nueva infraestructura y respetando la cola global.

### 4.1 Garantías y límites (sin exagerar)

| Propiedad | ¿Se garantiza? | Cómo / por qué no |
|---|---|---|
| **Misma transacción que el cambio** | Sí | El `CREATE (:AuditEvent …)` va en la misma función de `executeWrite` que la escritura del dominio: o se confirman ambos o ninguno. |
| **Fallo cerrado** en escrituras del dominio y de cuentas | Sí (por diseño) | Si el evento no se puede escribir, la operación falla (§6). |
| **Append-only** | **Solo por política de la aplicación** | MapaTI no tiene código que actualice o borre eventos, salvo la purga por retención, que deja su propio evento. No es una propiedad de la base de datos. |
| **Resistencia a la manipulación** | **No** | Un administrador de Neo4j o de Aura, o cualquiera que obtenga las credenciales del backend, puede crear, modificar o borrar `AuditEvent` con Cypher directo, sin pasar por MapaTI y sin dejar rastro en él. La auditoría registra lo que hace la aplicación; no protege frente al compromiso de la base de datos. |
| **Completitud frente a escrituras fuera de la API** | No | Cambios hechos con Cypher directo (p. ej. desde la consola de Aura) no generan eventos. Por eso `production-readiness-v1.md` prohíbe modificar producción fuera de la API salvo procedimiento documentado. |

Medidas que **reducen** el riesgo sin eliminarlo: credenciales de Neo4j solo en el gestor de secretos y rotadas; acceso a la consola de Aura mínimo y con MFA; usuario de aplicación sin privilegios de administración si el nivel de Aura lo permite (D-12); snapshots (permiten comparar, no prevenir).

**Evolución prevista** (no incluida en V1): exportar los eventos a un **almacenamiento externo append-only** con retención inmutable, fuera del alcance de las credenciales de Neo4j: en tiempo real desde los registros estructurados o por lotes. Opcionalmente, encadenar los eventos con un hash SHA-256 (biblioteca estándar, no criptografía propia): eso **detecta** modificaciones o huecos, pero **no los impide**, y solo es fiable si los últimos valores se anclan fuera de Neo4j (en el almacén externo). El formato del evento ya es independiente de Neo4j.

Reglas para no contaminar el modelo:

- `AuditEvent` **no tiene relaciones** con `Element`, `Incident` ni `Technician`: guarda `resourceType` y `resourceId` como propiedades. Así no afecta al análisis de impacto ni a las consultas del dominio, y un recurso eliminado conserva su historial.
- Ninguna consulta del dominio (`MATCH (e:Element)`, etc.) puede verse afectada: etiqueta distinta.
- Restricciones e índices propuestos en `propuesta-modelo-v0.4.md`.

## 5. Qué nunca se registra

- Contraseñas, códigos MFA, tokens, cookies, cabecera `Authorization`, secretos de configuración, el `client_secret` del IdP.
- **Emails**: solo en eventos de cuentas donde el email es el propio objeto (invitación); en el resto, ids. En `changes` de técnicos, el email se registra como `"email": "changed"`, sin valores.
- **Texto libre** (`description` de elementos e incidentes, `title` en eliminaciones): se registra que cambió y su longitud, no el contenido. Motivo: puede contener datos personales o secretos pegados (ver `threat-model-v1.md`, §3).
- IP completa: se trunca (/24 IPv4, /48 IPv6) en el evento persistente; la completa solo en registros con retención corta (decisión D-9).
- Mejora futura: en `incident.deleted`, copia de los campos **no sensibles** del incidente (id, gravedad, estado, `reportedAt`, elemento y técnico) en `changes`. En el alcance académico el evento conserva quién, cuándo y el `resourceId` eliminado.

## 6. Si la auditoría falla durante una operación

Es un compromiso explícito entre **garantía de auditoría** y **disponibilidad**:

| Tipo de evento | Política | Consecuencia |
|---|---|---|
| Escrituras del dominio y de cuentas (en Neo4j, misma transacción) | **Fallo cerrado**: si el `CREATE` del evento falla, la transacción entera falla y el cliente recibe el error habitual (500 genérico o la ambigüedad ya documentada). | No existe un cambio sin evento. Coste: un fallo de la auditoría impide escribir. Como el evento está en la misma BD y transacción, solo falla si falla la propia escritura del dominio, así que el riesgo añadido de indisponibilidad es pequeño (I). |
| Eventos sin transacción del dominio (`authz.denied` en Neo4j; `auth.*` en registros) | **Fallo abierto con alarma**: la operación continúa y se escribe un registro de error crítico. | Puede faltar un evento de inicio de sesión si falla la escritura; queda el registro del IdP como fuente secundaria. |
| Copia en registros estructurados | Mejor esfuerzo | No bloquea nada. |

Esta asimetría se acepta porque bloquear el inicio de sesión por un fallo del registro dejaría el sistema sin acceso, mientras que los cambios del grafo son los que deben tener responsable.

## 7. Integración con el código actual (diseño)

- `runWrite(work, { audit })`: el servicio pasa al ayudante común la descripción del evento; `runWrite` añade el `CREATE (:AuditEvent …)` dentro de la misma función de transacción, después de la escritura del dominio y **solo si** esta produjo cambios (p. ej. una desasignación de un incidente sin técnico, que hoy es idempotente, no genera evento o genera `outcome: noop`; decisión de implementación).
- El actor llega desde `req.auth` hasta el servicio como parámetro explícito (`actor`), no como variable global: los servicios siguen siendo funciones probables con dependencias inyectadas.
- `requestId`: middleware que genera un UUID por petición (o acepta uno válido del proxy) y lo devuelve en `X-Request-Id`; también aparece en los registros de error.
- Consulta básica: `GET /api/admin/audit?resourceType&resourceId&actorId&from&to&page&limit` (`audit:read`, solo `admin`), orden por `occurredAt` desc, `id`. Índices en `propuesta-modelo-v0.4.md`, §5.

## 8. Retención

Alcance académico: **sin purga**; los eventos se conservan durante la demostración. Mejora futura (D-9, valores provisionales sujetos a política organizacional): eventos persistentes 1 año; registros estructurados 30 días. Purga mediante un script de mantenimiento que pasa por la cola global (es una escritura), ejecutado manualmente o programado, y que deja a su vez un evento `audit.purged`.

## 9. Implementación (Audit Trail V1)

| Aspecto | Implementado | Respecto al diseño |
|---|---|---|
| Eventos del dominio | Las 21 acciones de elementos, relaciones, incidentes y técnicos (§2), `outcome: success`, en la misma `executeWrite` que el cambio. | Igual. |
| Cuentas | `user.created` (script `users:create`, `actorId: "system"`). | `user.role_changed`, `user.deactivated`, etc. no existen: no hay operaciones que los produzcan. |
| Autorización | `authz.denied` (`outcome: denied`) en una transacción propia, fallo abierto, solo para escrituras con 403. | Igual. |
| Sesión (`auth.*`) | No se registra en `AuditEvent`. | Igual (mejora futura). |
| Consulta | `GET /api/audit-events` (solo `audit:read`). | **Ruta distinta** (`/api/admin/audit` en el diseño). **No** se registra `audit.queried`: Audit Trail V1 excluye todos los GET. Se añaden los filtros `outcome` y `action`. |
| `runWrite` | `runWrite(work, { audit })`; `work(tx, audit)` declara el evento con `audit.record(...)` cuando el cambio se ha aplicado; `runWrite` lo escribe después, en la misma función transaccional. Sin evento declarado → error (fallo cerrado). | Las operaciones sin cambio ya responden 404/409 y no llegan a declarar evento: no existe `outcome: noop`. |
| Actor | `service.forActor({ actorId, requestId })` devuelve el servicio con el contexto fijado; una escritura sin actor falla. | Igual (parámetro explícito, sin variables globales). |
| Idempotencia | Id del evento generado fuera de la función transaccional; `MERGE … ON CREATE SET`. | Añadido: un reintento del driver no duplica el evento. |
| `requestId` | Middleware `request-id.js`: UUID nuevo por petición en `X-Request-Id`. | No se acepta uno del proxy (no hay proxy de confianza todavía). |
| `incident.deleted` | Conserva actor, fecha e id. | Sin copia de campos (como prevé §5 para el alcance académico). |
| Inmutabilidad | Append-only **por política de la aplicación**: no hay consultas ni endpoints de modificación o borrado. | Igual: **no** es técnicamente inmutable (§4.1). |
| Esquema | `audit_event_id_unique` y los índices `audit_event_actor_id`, `audit_event_occurred_at`, `audit_event_resource (resourceType, resourceId)` en `db:init`. | Pendiente de ejecutar en AuraDB. |
