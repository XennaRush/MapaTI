# Propuesta para un posible modelo de grafo v0.4 (seguridad)

**Estado: propuesta, no aprobada.** El modelo oficial sigue siendo `docs/modelo-datos/modelo-grafo-v0.3.md`, que **no se modifica**. No se ha migrado nada. Si se aprueba, se redactará `modelo-grafo-v0.4.md` siguiendo el formato de v0.3 (propiedades, reglas, restricciones, consultas) y se migrará en la fase correspondiente.

## 1. Motivo

La autenticación, la autorización y la auditoría necesitan guardar dos cosas que v0.3 no tiene: **cuentas de usuario** (con rol y estado propios, separadas de `Technician`) y **eventos de auditoría**. Se proponen como nodos nuevos **sin cambiar** ningún nodo, relación ni regla existente de v0.3.

## 2. Nodos nuevos

### `UserAccount`

| Propiedad | Tipo | Obligatoria | Notas |
|---|---|---|---|
| `id` | String (UUID) | Sí | Único. |
| `issuer` | String | Sí tras el primer inicio de sesión | `iss` del IdP. |
| `subject` | String | Sí tras el primer inicio de sesión | `sub` del IdP. Único junto con `issuer`. |
| `email` | String | Sí | Email de inicio de sesión (invitaciones). Minúsculas. Único. Dato personal: solo visible con `users:admin`. |
| `displayName` | String | Sí | Para la interfaz y la auditoría. |
| `role` | String | Sí | `admin` \| `operator` \| `viewer`. |
| `status` | String | Sí | `invited` \| `active` \| `disabled`. |
| `createdAt`, `updatedAt` | DateTime | Sí | Como en v0.3. |
| `lastLoginAt` | DateTime | No | Informativa. |

### `AuditEvent`

| Propiedad | Tipo | Obligatoria | Notas |
|---|---|---|---|
| `id` | String (UUID) | Sí | Único. |
| `at` | DateTime | Sí | Indexada. |
| `action` | String | Sí | Catálogo de `audit-trail-architecture-v1.md`, §2. |
| `outcome` | String | Sí | `success` \| `denied` \| `failed`. |
| `actorAccountId` | String | No (scripts) | Id de `UserAccount`; **propiedad, no relación**. Indexada. |
| `actorRole` | String | No | Rol en el momento del evento. |
| `resourceType`, `resourceId` | String | No | Indexada `resourceId`. |
| `relatedIds` | List<String> | No | |
| `changes` | String (JSON) | No | Lista `{ field, before, after }` sin datos sensibles. |
| `requestId`, `clientIp`, `userAgentFamily` | String | No | IP truncada. |
| `schemaVersion` | Integer | Sí | |

`AuditEvent` es **append-only por política de la aplicación**: MapaTI no tiene ninguna operación que lo actualice o lo borre, salvo la purga por retención (que deja su propio evento). No es inmutable a nivel de base de datos: quien tenga credenciales de Neo4j puede alterarlo (límites en `audit-trail-architecture-v1.md`, §4.1).

## 3. Relación nueva

`(:UserAccount)-[:REPRESENTS]->(:Technician)`: opcional; como máximo una por cuenta y una por técnico (regla de servicio, como las cardinalidades de v0.3). Sin propiedades.

`AuditEvent` **no** tiene relaciones (decisión deliberada: no interfiere con el dominio ni con el análisis de impacto, y conserva la historia de recursos eliminados).

## 4. Restricciones e índices propuestos

```cypher
CREATE CONSTRAINT user_account_id_unique IF NOT EXISTS FOR (u:UserAccount) REQUIRE u.id IS UNIQUE;
CREATE CONSTRAINT user_account_email_unique IF NOT EXISTS FOR (u:UserAccount) REQUIRE u.email IS UNIQUE;
CREATE CONSTRAINT user_account_subject_unique IF NOT EXISTS FOR (u:UserAccount) REQUIRE (u.issuer, u.subject) IS UNIQUE;
CREATE CONSTRAINT audit_event_id_unique IF NOT EXISTS FOR (a:AuditEvent) REQUIRE a.id IS UNIQUE;
CREATE INDEX audit_event_at IF NOT EXISTS FOR (a:AuditEvent) ON (a.at);
CREATE INDEX audit_event_resource IF NOT EXISTS FOR (a:AuditEvent) ON (a.resourceId);
CREATE INDEX audit_event_actor IF NOT EXISTS FOR (a:AuditEvent) ON (a.actorAccountId);
```

(Sintaxis a verificar con `EXPLAIN`/`SHOW CONSTRAINTS` en la instancia de desarrollo durante la migración; la unicidad compuesta es de Neo4j 5.)

## 5. Reglas nuevas

1. Debe existir siempre al menos una `UserAccount` con `role = 'admin'` y `status = 'active'` (comprobación en el servicio, bajo la cola global, dentro de la transacción).
2. Una cuenta `invited` no tiene `issuer`/`subject` hasta su primer inicio de sesión.
3. Cambiar el rol o el estado de una cuenta genera un `AuditEvent` en la misma transacción.
4. Toda escritura del dominio genera un `AuditEvent` en la misma transacción (fallo cerrado).
5. Ninguna consulta del dominio existente cambia: las etiquetas nuevas no aparecen en sus `MATCH`.

## 6. Impacto en lo existente

- Consultas de v0.3: ninguno (etiquetas distintas).
- `db:init`: añadir las restricciones e índices de §4 (idempotentes).
- Panel operativo y análisis de impacto: ninguno.
- Datos: los `AuditEvent` crecen con cada escritura; estimación de volumen y retención en `audit-trail-architecture-v1.md`, §8.

## 7. Alternativas descartadas

- **Convertir `Technician` en cuenta** (añadir rol y sujeto a `Technician`): mezcla dos ciclos de vida; descartado (obligatorio por requisito).
- **Auditoría como relaciones** `(:UserAccount)-[:PERFORMED]->(:AuditEvent)-[:ON]->(:Incident)`: consultas cómodas, pero acopla el historial al dominio (un incidente eliminado perdería la relación) y añade relaciones que el análisis de impacto debería excluir explícitamente.
