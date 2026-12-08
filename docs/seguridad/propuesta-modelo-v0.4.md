# Propuesta de modelo de grafo v0.4: especificación mínima (seguridad académica)

> **Actualización (Authentication Foundation V1):** esta propuesta se ha convertido en el modelo oficial `docs/modelo-datos/modelo-grafo-v0.4.md`, que indica qué partes están implementadas en el código (`UserAccount`) y cuáles siguen pendientes (`AuditEvent`, `REPRESENTS`, migración en AuraDB). El texto siguiente se conserva como registro de la propuesta aprobada.

**Estado: aprobada y convertida en el modelo oficial `docs/modelo-datos/modelo-grafo-v0.4.md`, que es el que refleja la implementación (`UserAccount` y `AuditEvent` en el código; migración en AuraDB pendiente). Este documento se conserva como registro de la propuesta; el texto siguiente es el original.** El modelo oficial sigue siendo `docs/modelo-datos/modelo-grafo-v0.3.md`, que **no se modifica**. No se ha migrado nada ni se ha conectado a ninguna base de datos. Esta propuesta solo se convertirá en `modelo-grafo-v0.4.md` (con el formato de v0.3) cuando complete la revisión final del diseño; la migración se hará en la fase 1 del roadmap académico (`README.md`).

## 1. Motivo y criterio

La autenticación y la auditoría del alcance académico (`README.md`, «Alcance académico de implementación») necesitan guardar dos cosas que v0.3 no tiene: **quién puede acceder** (cuenta, rol, si está activa) y **qué operaciones se hicieron** (eventos de auditoría). Criterio de esta especificación: cada propiedad, relación, restricción e índice responde a una necesidad concreta de esas dos funciones; no se añade nada por anticipado.

No se modifica ningún nodo, relación, propiedad ni regla de v0.3.

```mermaid
flowchart LR
  UA["UserAccount<br/>id · issuer · subject · displayName<br/>role · active · createdAt · updatedAt"]
  T["Technician<br/>(v0.3, sin cambios)"]
  AE["AuditEvent<br/>id · actorId · action · resourceType · resourceId<br/>occurredAt · outcome · requestId"]
  G["Grafo de infraestructura v0.3<br/>Element · Incident · DEPENDS_ON · CONNECTED_TO · OCCURRED_ON · ASSIGNED_TO"]
  UA -- "REPRESENTS (opcional, 0..1 : 0..1)" --> T
  AE -. "actorId (referencia escalar)" .-> UA
  AE -. "resourceType + resourceId (referencias escalares)" .-> G
```

Las flechas discontinuas **no son relaciones** del grafo: son propiedades de `AuditEvent` que guardan ids.

## 2. `UserAccount`

Representa una cuenta que puede acceder a MapaTI. Es **independiente de `Technician`**: una persona puede tener cuenta sin ser técnico, ser técnico sin cuenta, o ambas cosas (vinculadas por `REPRESENTS`, §4).

| Propiedad | Tipo | Obligatoria | Justificación |
|---|---|---|---|
| `id` | String (UUID v4) | Sí | Identificador interno estable. Es el `actorId` de la auditoría y la clave de la sesión del backend; no depende del proveedor. |
| `issuer` | String | Sí | Claim `iss` del ID token (URL del tenant de Auth0). Distingue al **proveedor**: el mismo `sub` en otro emisor es otra identidad. |
| `subject` | String | Sí | Claim `sub` del ID token (p. ej. `auth0\|…`). Identifica al **sujeto autenticado** dentro del emisor; no cambia aunque cambie el email. |
| `displayName` | String | Sí | Única información de perfil necesaria: mostrar quién ha iniciado sesión (`GET /api/me`) y leer la auditoría. Se actualiza desde el claim `name` en cada inicio de sesión. |
| `role` | String | Sí | `admin` \| `operator` \| `viewer`. Autoritativo en MapaTI; no se lee de roles ni claims del proveedor. |
| `active` | Boolean | Sí | `false` impide iniciar sesión y, como se comprueba en cada petición, invalida las sesiones abiertas en la siguiente petición. Mismo patrón que `Technician.active` en v0.3. |
| `createdAt` | DateTime | Sí | Saber desde cuándo existe una cuenta al revisar accesos; coherente con el resto de nodos de v0.3. |
| `updatedAt` | DateTime | Sí | Saber cuándo cambió por última vez el rol, el estado o el nombre; coherente con v0.3. |

**Identidad externa**: una cuenta se identifica por el par **(`issuer`, `subject`)**, nunca por el email. Se **descarta guardar el email**: no hace falta para identificar ni para autorizar, y evitarlo reduce datos personales (minimización). Tampoco se guardan contraseñas, hashes, tokens del proveedor ni refresh tokens: la autenticación la hace Auth0 y MapaTI solo recibe el ID token validado en el backend.

Reglas:

1. **Alta y cambios de rol o estado mediante un script de línea de comandos** ejecutado por quien opera el servidor (alcance académico: sin invitaciones ni interfaz de administración de cuentas). El `subject` se copia del panel de Auth0 tras crear allí el usuario de prueba.
2. En el *callback* OIDC, el backend busca la cuenta por (`issuer`, `subject`). Si no existe o `active = false`, no se crea sesión y se informa «Cuenta no habilitada en MapaTI». **No hay alta automática** en el primer inicio de sesión.
3. Debe existir siempre al menos una cuenta con `role = 'admin'` y `active = true`. El script lo comprueba dentro de la misma transacción antes de degradar o desactivar un administrador.
4. Las cuentas no se borran: se desactivan (conserva la trazabilidad de `actorId` en la auditoría).

## 3. `AuditEvent`

Representa un evento de auditoría generado por una operación relevante (catálogo en `audit-trail-architecture-v1.md`, §2).

| Propiedad | Tipo | Obligatoria | Justificación |
|---|---|---|---|
| `id` | String (UUID v4) | Sí | Identificar el evento y paginar de forma estable. |
| `actorId` | String | Sí | `UserAccount.id` de quien actuó; `system` para el script de cuentas. Referencia escalar, no relación. |
| `action` | String | Sí | Qué se hizo (`incident.created`, `dependency.deleted`, `user.role_changed`, `authz.denied`, …). |
| `resourceType` | String | Sí | `Element`, `Incident`, `Technician`, `Dependency`, `Connection` o `UserAccount`. |
| `resourceId` | String | No | Id del recurso afectado cuando existe: su UUID (para relaciones `DEPENDS_ON`/`CONNECTED_TO`, que no tienen id propio, el compuesto `<origen>:<destino>`). Se omite cuando el recurso no existe, p. ej. una creación rechazada con 403 antes de generarlo; nunca se usan UUID ficticios ni valores artificiales. |
| `occurredAt` | DateTime | Sí | Instante del servidor. Orden de la consulta de auditoría. |
| `outcome` | String | Sí | `success` (operación confirmada) \| `denied` (intento de escritura rechazado con 403). |
| `requestId` | String | No | Id de la petición HTTP (cabecera `X-Request-Id`) para cruzar el evento con los registros. Ausente en eventos del script. |

No contiene contraseñas, tokens, cookies, credenciales, emails ni texto libre (`description`, `title`): solo ids y códigos. Los campos ampliados del diseño de referencia (`actorRole`, `changes`, IP truncada, agente de usuario, copia de los campos de un incidente eliminado) quedan como mejora futura.

Reglas:

1. **Misma transacción**: un evento `success` se crea dentro de la misma función de transacción (`executeWrite`, vía `runWrite`) que la modificación auditada. Se confirman los dos o ninguno.
2. **Fallo cerrado** para escrituras del dominio y de cuentas: si el evento no se puede crear, la operación falla.
3. Eventos `denied`: se escriben en su propia transacción, con **fallo abierto** (si fallan, queda un registro de error y la respuesta 403 no cambia), porque no hay modificación del dominio a la que acompañar.
4. **Append-only por política de la aplicación**: MapaTI no tiene ninguna operación que actualice o borre eventos. No es inmutable a nivel de base de datos: un administrador de Neo4j o quien obtenga sus credenciales puede alterarlos (límites en `audit-trail-architecture-v1.md`, §4.1).
5. Sin relaciones: no aparece en el grafo de infraestructura y un recurso eliminado conserva su historial.

## 4. `REPRESENTS`

`(:UserAccount)-[:REPRESENTS]->(:Technician)`: indica que una cuenta de acceso corresponde a un técnico, sin fusionar las dos entidades. Sin propiedades.

| Aspecto | Definición |
|---|---|
| Dirección | De `UserAccount` (quien accede) a `Technician` (quien atiende). |
| Cardinalidad | Opcional en ambos extremos: cada cuenta representa **como máximo un** técnico y cada técnico está representado por **como máximo una** cuenta (0..1 : 0..1). Regla de servicio, como las cardinalidades de v0.3. |
| Creación | Por el script de cuentas, de forma explícita. Requiere que la cuenta y el técnico existan, estén activos y no tengan ya un vínculo. **Nunca automática** (p. ej. por coincidencia de nombre o email). Se audita (`user.technician_linked`) en la misma transacción. |
| Eliminación | Por el script, de forma explícita. Solo borra la relación, nunca la cuenta ni el técnico. Se audita (`user.technician_unlinked`). |
| Desactivación de la cuenta | El vínculo **se conserva** (histórico); la cuenta no puede iniciar sesión. El técnico no cambia. |
| Desactivación del técnico | El vínculo **se conserva**; la cuenta sigue funcionando con su rol. Se aplican las reglas de v0.3 de técnicos inactivos (no recibe asignaciones nuevas). |
| Efecto en permisos | **Ninguno**: los permisos dependen solo de `UserAccount.role`. El vínculo es informativo (p. ej. mostrar en `GET /api/me` qué técnico es el usuario). |

## 5. Restricciones e índices

Solo los necesarios para integridad o para una consulta prevista:

```cypher
// Integridad: identificar cuentas (sesión, actorId).
CREATE CONSTRAINT user_account_id_unique IF NOT EXISTS
FOR (u:UserAccount) REQUIRE u.id IS UNIQUE;

// Integridad: evitar identidades externas duplicadas; además, es la búsqueda del callback OIDC.
CREATE CONSTRAINT user_account_identity_unique IF NOT EXISTS
FOR (u:UserAccount) REQUIRE (u.issuer, u.subject) IS UNIQUE;

// Integridad: identificar eventos.
CREATE CONSTRAINT audit_event_id_unique IF NOT EXISTS
FOR (a:AuditEvent) REQUIRE a.id IS UNIQUE;

// Consulta básica de auditoría: listado por fecha (orden y filtro from/to).
CREATE INDEX audit_event_occurred_at IF NOT EXISTS
FOR (a:AuditEvent) ON (a.occurredAt);

// Consulta: historial de un recurso.
CREATE INDEX audit_event_resource IF NOT EXISTS
FOR (a:AuditEvent) ON (a.resourceType, a.resourceId);

// Consulta: operaciones de un actor.
CREATE INDEX audit_event_actor IF NOT EXISTS
FOR (a:AuditEvent) ON (a.actorId);
```

No se proponen restricciones de existencia de propiedades (las obligatorias las valida el servicio, como en v0.3) ni índices sobre `role`, `active` o `action` (sin consulta que los necesite con el volumen de una demostración). La sintaxis se verificará con `SHOW CONSTRAINTS`/`SHOW INDEXES` en la instancia de desarrollo durante la migración.

## 6. Compatibilidad

- **El modelo v0.3 no se modifica**: ni nodos, ni relaciones, ni propiedades, ni reglas.
- **No se realizan migraciones todavía**; tampoco se crea `modelo-grafo-v0.4.md`.
- Aprobada como **base de diseño** para la implementación académica; no es todavía el modelo oficial: lo será `modelo-grafo-v0.4.md`, que se redactará y migrará en la fase 1.
- **No se añaden relaciones al grafo de infraestructura** (`Element`, `Incident` y sus relaciones). La única relación nueva, `REPRESENTS`, une una cuenta con un técnico.
- `AuditEvent` usa **referencias escalares** (`actorId`, `resourceType`, `resourceId`) en lugar de relaciones con el dominio.
- Consultas existentes: no cambian. Ninguna consulta de v0.3 recorre relaciones genéricas de `Technician` (verificado en `backend/src/repositories`: los recuentos genéricos `COUNT { (i)--() }` son sobre `Incident`, que no recibe relaciones nuevas). El análisis de impacto solo recorre `DEPENDS_ON`.
- `db:init`: añadirá las restricciones e índices de §5 (idempotentes) en la fase 1.

## 7. Alternativas descartadas

- **Convertir `Technician` en cuenta**: mezcla dos ciclos de vida; descartado (requisito).
- **Identificar la cuenta por email**: el email puede cambiar o reutilizarse y no distingue proveedores; descartado en favor de (`issuer`, `subject`).
- **Auditoría como relaciones** (`(:UserAccount)-[:PERFORMED]->(:AuditEvent)-[:ON]->(:Incident)`): acopla el historial al dominio (un incidente eliminado perdería su historial) y añade relaciones que otras consultas deberían excluir.
- **Nodo `Session`**: las sesiones viven en memoria (D-4); no se persisten.
