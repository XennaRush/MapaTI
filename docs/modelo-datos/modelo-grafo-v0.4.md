# Modelo de grafo de MapaTI, versión 0.4

| Campo | Valor |
|---|---|
| Documento | Modelo de grafo de MapaTI |
| Archivo | `docs/modelo-datos/modelo-grafo-v0.4.md` |
| Versión | 0.4 (amplía v0.3 con cuentas de acceso y auditoría) |
| Versión anterior | 0.3 (`docs/modelo-datos/modelo-grafo-v0.3.md`, **se conserva sin cambios** y sigue rigiendo el grafo de infraestructura) |
| Base | Propuesta aprobada `docs/seguridad/propuesta-modelo-v0.4.md` |
| Base de datos | Neo4j AuraDB Free (Neo4j 5.x) |
| Lenguaje de consulta | Cypher |
| Estado | `UserAccount` (Authentication Foundation V1) y `AuditEvent` (Audit Trail V1) **implementados en el código** y **pendientes de migración y verificación en AuraDB**. `REPRESENTS`: **diseño, no implementado**. |

## Registro de cambios

### v0.4 (respecto a v0.3)

- Nuevo nodo `UserAccount`: cuenta de acceso a MapaTI, independiente de `Technician` (§2).
- Nuevo nodo `AuditEvent`: evento de auditoría (§3).
- Nueva relación `REPRESENTS` entre `UserAccount` y `Technician` (§4). Solo diseño.
- Nuevas restricciones de unicidad de `UserAccount` y `AuditEvent`, e índices de `AuditEvent` (§5), añadidos a `db:init` de forma aditiva e idempotente.
- **Sin cambios** en `Element`, `Incident`, `Technician`, `DEPENDS_ON`, `CONNECTED_TO`, `OCCURRED_ON`, `ASSIGNED_TO` ni en ninguna regla de v0.3 (integridad, ciclos, cola de escritura, ciclo de vida, análisis de impacto).

## 1. Alcance y estado por componente

| Componente | Diseño | Código | Base de datos (AuraDB) |
|---|---|---|---|
| `UserAccount` (nodo y reglas) | Cerrado (§2) | **Implementado**: validación, repositorio, servicio, script `users:create`, uso en `/auth/callback` y en `requireAuthenticated` | **Pendiente**: no se ha creado ninguna cuenta ni ejecutado `db:init` con las restricciones nuevas |
| Restricciones de `UserAccount` | Cerrado (§5) | **Preparadas** en `backend/src/scripts/neo4j-constraints.js` (usadas por `npm run db:init`) | **Pendiente**: se crearán en la campaña de migración |
| `AuditEvent` | Cerrado (§3) | **Implementado**: validación, repositorio, `runWrite` con evento en la misma transacción, `authz.denied`, `GET /api/audit-events` (`docs/arquitectura/api-audit.md`) | **Pendiente**: no existe ningún evento en AuraDB |
| Índices y restricción de `AuditEvent` | Cerrado (§5) | **Preparados** en `neo4j-constraints.js` (`db:init`) | **Pendiente**: se crearán en la campaña de migración |
| `REPRESENTS` | Cerrado (§4) | No implementado | No existe |

«Implementado en el código» significa probado con pruebas automatizadas sobre un doble de Neo4j. La integración real (restricciones creadas en `MapaTI-Development`, alta de una cuenta con el script y un inicio de sesión de extremo a extremo con Auth0) queda para una campaña posterior, antes de usar cuentas reales.

```mermaid
flowchart LR
  UA["UserAccount<br/>id · issuer · subject · displayName<br/>role · active · createdAt · updatedAt"]
  T["Technician<br/>(v0.3, sin cambios)"]
  AE["AuditEvent<br/>id · actorId · action · resourceType · resourceId<br/>occurredAt · outcome · requestId"]
  G["Grafo de infraestructura v0.3<br/>Element · Incident · DEPENDS_ON · CONNECTED_TO · OCCURRED_ON · ASSIGNED_TO"]
  UA -- "REPRESENTS (pendiente, 0..1 : 0..1)" --> T
  AE -. "actorId (referencia escalar)" .-> UA
  AE -. "resourceType + resourceId (referencias escalares)" .-> G
```

Las flechas discontinuas **no son relaciones** del grafo: son propiedades de `AuditEvent` que guardan ids.

## 2. `UserAccount` (implementado en el código)

Representa una cuenta que puede acceder a MapaTI. Es **independiente de `Technician`**: una persona puede tener cuenta sin ser técnico, ser técnico sin cuenta, o ambas cosas (vinculadas en el futuro por `REPRESENTS`, §4).

| Propiedad | Tipo | Obligatoria | Descripción |
|---|---|---|---|
| `id` | String (UUID v4) | Sí | Identificador interno estable, generado por el backend (`crypto.randomUUID`). Es la clave de la sesión del backend y el futuro `actorId` de la auditoría. |
| `issuer` | String | Sí | Claim `iss` del ID token: URL del tenant de Auth0 con barra final (`https://<tenant>.<región>.auth0.com/`). El script la toma de `AUTH0_ISSUER`, normalizada igual que el claim. |
| `subject` | String | Sí | Claim `sub` del ID token (p. ej. `auth0\|…`). Sin espacios, ≤ 255 caracteres. |
| `displayName` | String | Sí | Nombre visible, ≤ 100 caracteres, sin caracteres de control. Nunca un email. Lo fija el script y se actualiza desde el claim verificado `name` (o `nickname`) en cada inicio de sesión, solo si cambió. |
| `role` | String | Sí | `admin` \| `operator` \| `viewer`. Propiedad de MapaTI, no del proveedor. |
| `active` | Boolean | Sí | `true` al registrarla. `false` impide iniciar sesión e invalida las sesiones abiertas en su siguiente petición. |
| `createdAt` | DateTime | Sí | `datetime()` del servidor al crearla. |
| `updatedAt` | DateTime | Sí | `datetime()` del servidor en cada cambio (alta y actualización de `displayName`). |

**No se almacenan**: email, contraseñas, hashes, tokens del proveedor (ID, access o refresh) ni datos de la sesión. Ninguna propiedad fuera de la tabla.

### 2.1 Reglas

1. **Identidad externa**: el par (`issuer`, `subject`) identifica la cuenta. El email nunca se usa como identidad.
2. **Alta solo por el script** `npm run users:create` (con el backend **detenido**). No existe ninguna ruta HTTP que cree, modifique o elimine cuentas.
3. **Sin alta automática**: en `/auth/callback`, una identidad válida sin `UserAccount` no obtiene sesión (`not_registered`).
4. Cuenta con `active = false`: no inicia sesión (`account_disabled`) y pierde el acceso en la siguiente petición (el middleware consulta la cuenta en cada petición protegida).
5. **Al menos un administrador activo**: si todavía no hay ninguna cuenta `admin` activa, la cuenta que se registre debe ser `admin` (comprobado en la misma transacción que el alta). En esta fase ninguna operación degrada ni desactiva cuentas, así que la regla no puede romperse desde MapaTI.
6. **El rol es de MapaTI**: se asigna al registrar la cuenta; ningún claim del proveedor lo modifica y ningún usuario puede asignárselo. Ninguna operación de MapaTI cambia roles ni desactiva cuentas (RBAC V1 no las incluye; quedan para una fase posterior, que deberá proteger al último `admin`).
7. **No se eliminan físicamente**: se desactivarán (operación prevista para fases posteriores).
8. Identidad duplicada: el alta se rechaza (409 / código 1 en el script) sin crear otro nodo ni cambiar el rol de la cuenta existente.
9. **Permisos por rol** (RBAC V1, implementado en el código): cada endpoint exige un permiso según `UserAccount.role`, leído de Neo4j en cada petición (`authorize(permiso)`, `backend/src/security/policy.js`; matriz en `docs/seguridad/permissions-matrix-v1.md`).

### 2.2 Operaciones y transacciones

| Operación | Tipo | Camino |
|---|---|---|
| Buscar por (`issuer`, `subject`) (callback OIDC) | Lectura | `executeRead`, fuera de la cola |
| Buscar por `id` (cada petición protegida) | Lectura | `executeRead`, fuera de la cola |
| Alta (script) | Escritura | `runWrite`: cola global, una transacción `executeWrite` con el tiempo máximo común (comprobación de duplicado y de primer admin + `MERGE` por `id`) |
| Actualizar `displayName` (callback) | Escritura | `runWrite`; solo escribe si el nombre cambió |

Todas las consultas son Cypher de texto fijo con parámetros (`backend/src/repositories/user-account.repository.js`). El alta es idempotente respecto a su `id`: un reintento del driver tras un resultado ambiguo encuentra el nodo y no crea otro.

## 3. `AuditEvent` (implementado en el código)

Sin cambios respecto a la propuesta aprobada (`propuesta-modelo-v0.4.md`, §3). Implementado en Audit Trail V1; catálogos cerrados en `backend/src/validation/audit.validation.js`, consultas en `backend/src/repositories/audit.repository.js`.

| Propiedad | Tipo | Obligatoria | Descripción |
|---|---|---|---|
| `id` | String (UUID v4) | Sí | Identificador del evento. |
| `actorId` | String | Sí | `UserAccount.id` de quien actuó; `system` para el script de cuentas. Referencia escalar. |
| `action` | String | Sí | Qué se hizo, de un catálogo cerrado (`incident.created`, `dependency.deleted`, `user.created`, `authz.denied`, …; lista completa en `api-audit.md`, §1). |
| `resourceType` | String | Sí | `Element`, `Incident`, `Technician`, `Dependency`, `Connection` o `UserAccount`. |
| `resourceId` | String | No | Id del recurso afectado si existe (dependencias: `<dependiente>:<requerido>`; conexiones: los dos UUID ordenados); se omite si el recurso no existe o no hay un id válido. |
| `occurredAt` | DateTime | Sí | Instante del servidor (`datetime()` de Neo4j). |
| `outcome` | String | Sí | `success` \| `denied`. |
| `requestId` | String | No | Id de la petición HTTP; ausente en eventos del script. |

Reglas: alta con `MERGE` por `id` (un reintento del driver no duplica el evento); `success` en la misma transacción que la escritura auditada (vía `runWrite`) y con fallo cerrado; `denied` en transacción propia con fallo abierto; append-only por política de la aplicación (no inmutable frente a un administrador de Neo4j); sin relaciones; sin contraseñas, tokens, cookies, emails ni texto libre.

## 4. `REPRESENTS` (diseño, no implementado)

`(:UserAccount)-[:REPRESENTS]->(:Technician)`, sin propiedades. Sin cambios respecto a la propuesta aprobada (`propuesta-modelo-v0.4.md`, §4):

- Dirección: de la cuenta (quien accede) al técnico (quien atiende).
- Cardinalidad 0..1 : 0..1, regla de servicio.
- Creación y eliminación solo explícitas por el script de cuentas, nunca automáticas (ni por nombre ni por email); auditadas.
- Desactivar la cuenta o el técnico conserva el vínculo.
- Sin efecto en permisos: dependen solo de `UserAccount.role`.

En esta fase no se crea ninguna relación `REPRESENTS` y el script de cuentas no ofrece la operación.

## 5. Restricciones e índices

### 5.1 Preparadas en esta fase (`UserAccount`)

```cypher
// Integridad: identificar cuentas (sesión, futuro actorId).
CREATE CONSTRAINT user_account_id_unique IF NOT EXISTS
FOR (u:UserAccount) REQUIRE u.id IS UNIQUE;

// Integridad: evitar identidades externas duplicadas; además, es la búsqueda del callback OIDC.
CREATE CONSTRAINT user_account_identity_unique IF NOT EXISTS
FOR (u:UserAccount) REQUIRE (u.issuer, u.subject) IS UNIQUE;
```

- Están en `backend/src/scripts/neo4j-constraints.js`, junto a las cuatro de v0.3 (que no cambian), y las aplica `npm run db:init` con el mismo procedimiento: consulta previa (`SHOW CONSTRAINTS`), detección de conflictos de nombre o de restricciones equivalentes con otro nombre, creación solo de las que faltan (`IF NOT EXISTS`) y verificación final. Es aditivo: no modifica ni elimina restricciones existentes.
- `db:init` **no se ha ejecutado** con estas restricciones. Hasta que se cree `user_account_identity_unique`, la unicidad de la identidad la garantiza la comprobación dentro de la transacción de alta, serializada por la cola global (una sola instancia, script con el backend detenido). La restricción añadirá la garantía nativa.

### 5.2 Preparadas en Audit Trail V1 (`AuditEvent`)

```cypher
CREATE CONSTRAINT audit_event_id_unique IF NOT EXISTS
FOR (a:AuditEvent) REQUIRE a.id IS UNIQUE;

CREATE INDEX audit_event_occurred_at IF NOT EXISTS
FOR (a:AuditEvent) ON (a.occurredAt);

CREATE INDEX audit_event_resource IF NOT EXISTS
FOR (a:AuditEvent) ON (a.resourceType, a.resourceId);

CREATE INDEX audit_event_actor_id IF NOT EXISTS
FOR (a:AuditEvent) ON (a.actorId);
```

Están en `backend/src/scripts/neo4j-constraints.js` y las aplica `npm run db:init` con el mismo procedimiento que las restricciones (para los índices: `SHOW INDEXES`, detección de conflictos de nombre o de índices RANGE equivalentes con otro nombre, `IF NOT EXISTS` y verificación final). **No se ha ejecutado** contra AuraDB. Hasta entonces, la unicidad del `id` la garantizan el UUID v4 y el `MERGE` por id.

## 6. Compatibilidad con v0.3

- Ningún nodo, relación, propiedad, restricción ni regla de v0.3 cambia.
- `UserAccount` y `AuditEvent` no tienen relaciones en esta fase: no aparece en el grafo de infraestructura, el análisis de impacto (que solo recorre `DEPENDS_ON`) no lo ve y ninguna consulta existente lo recorre.
- Las escrituras de cuentas y de eventos de auditoría comparten la cola global de escritura con las del dominio (una sola instancia, modelo v0.3, 6.9).

## 7. Migración pendiente (campaña posterior)

Antes de usar la autenticación con cuentas reales:

1. Confirmar que la conexión apunta a `MapaTI-Development`.
2. Ejecutar `npm run db:init` y comprobar en su resumen que las siete restricciones (las cuatro de v0.3, las dos de `UserAccount` y la de `AuditEvent`) y los tres índices de `AuditEvent` quedan verificados.
3. Con el backend detenido, registrar la primera cuenta `admin` con `npm run users:create -- … --apply` (simulación previa sin `--apply`).
4. Iniciar sesión con Auth0 de extremo a extremo y comprobar `GET /api/me`, cuenta no registrada, cuenta desactivada (desactivación manual controlada) y cierre de sesión.
5. Registrar la evidencia en `docs/pruebas/`.
