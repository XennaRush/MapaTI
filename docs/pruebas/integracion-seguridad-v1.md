# Plan de integración real: Authentication, RBAC y Audit Trail V1

**Estado: preparado, NO ejecutado.** Este documento describe la campaña que verificará con **Auth0 real** y **Neo4j AuraDB 5.27** (`MapaTI-Development`) lo que hasta ahora solo se ha probado con un proveedor OIDC simulado y dobles de Neo4j (PR #19). No se ha creado ninguna cuenta en Auth0, no se ha ejecutado `db:init`, no se ha registrado ninguna `UserAccount` y no se ha escrito nada en AuraDB.

La campaña empieza solo con autorización expresa, después de que se haya configurado Auth0 (`docs/seguridad/auth0-setup-v1.md`). Cada fase tiene criterios de parada: ante cualquier resultado inesperado **se detiene la campaña y se informa antes de seguir**.

Referencias: `docs/seguridad/auth0-setup-v1.md` (Auth0), `docs/modelo-datos/modelo-grafo-v0.4.md` §5 y §7 (esquema y migración), `docs/seguridad/permissions-matrix-v1.md` (permisos), `docs/arquitectura/api-audit.md` (auditoría), `docs/seguridad/demo-scenarios-v1.md` (guion de demostración).

## 0. Resumen de la campaña

| Fase | Qué se hace | Escribe en AuraDB | Escribe en Auth0 |
|---|---|---|---|
| P | Preflight (§2) | No | No |
| A | Verificación de la configuración de Auth0 (§3) | No | No (la configuración la hace antes quien administra el tenant) |
| B | Esquema v0.4: `db:init` (§4) | Solo esquema (restricciones e índices) | No |
| C | Registro de las cuentas Admin, Operator y Viewer (§5) | 3 `UserAccount` + 3 `AuditEvent` (`user.created`) | No (los usuarios se crean antes, en la fase A) |
| D | Pruebas de autenticación (§6) | No (solo lecturas) | No |
| E | Pruebas de permisos (§7) | Datos de prueba `INT-SEC-…` + eventos | No |
| F | Pruebas de auditoría (§8) | Datos de prueba `INT-SEC-…` + eventos | No |
| G | Comprobaciones de seguridad y cierre (§9, §10) | No | No |

## 1. Decisiones que deben aprobarse antes de empezar

| # | Decisión | Propuesta |
|---|---|---|
| DI-1 | Datos de dominio creados en las fases E y F | Nombres con el prefijo `INT-SEC-`. Al terminar se **desactivan** por la API (operación auditada) y se conservan. Los incidentes de prueba `open` se pueden eliminar por la API como `admin`. Cualquier borrado físico adicional (Cypher manual) requiere autorización aparte. |
| DI-2 | `AuditEvent` generados por la campaña | **Se conservan** (política append-only de la aplicación; son la evidencia). No se borran ni se editan. |
| DI-3 | Pruebas opcionales que exigen cambiar una `UserAccount` directamente en Neo4j (desactivación, cambio de rol; §6 D-9 y §7 E-9) | No existe endpoint para esas operaciones. Solo se ejecutan con autorización expresa, sobre una cuarta cuenta de prueba, con una sentencia Cypher parametrizada revisada antes. Ese cambio **no** queda auditado (ocurre fuera de la aplicación) y se anota en la evidencia. |
| DI-4 | Usuario de Auth0 sin `UserAccount` (§6 D-4) | Un cuarto usuario de Auth0 («Sin cuenta») que **nunca** se registra en MapaTI. |
| DI-5 | Nombres visibles | `Administrador MapaTI`, `Operador MapaTI`, `Consulta MapaTI` (nunca un email: el script lo rechaza). |

## 2. Preflight (antes de cualquier escritura)

Marcar cada punto. Si alguno falla, no se continúa.

### 2.1 Repositorio y código

- [ ] P-1. Rama `feature/authentication-foundation-v1` con el último commit del PR #19, árbol limpio (`git status`).
- [ ] P-2. `npm ci` no es necesario si `node_modules` coincide con los `package-lock.json` (no se añaden dependencias en la campaña).
- [ ] P-3. Pruebas completas en verde: backend `npm test` (1006) y frontend `npx vitest run` (607).
- [ ] P-4. Build de producción del frontend correcto (`npm run build`).
- [ ] P-5. Node ≥ 24 (`node --version`).

### 2.2 Secretos (sin leer ni mostrar `.env`)

- [ ] P-6. `backend/.env` está ignorado y no versionado: `git check-ignore backend/.env` lo devuelve y `git ls-files backend/.env` no devuelve nada. **No** se abre, imprime ni copia `.env` en la terminal, en capturas ni en la evidencia.
- [ ] P-7. Quien administra el entorno confirma (sin mostrar valores) que `.env` contiene `PORT`, `FRONTEND_ORIGIN=http://localhost:5173`, `AUTH0_ISSUER` (con `https://` y barra final), `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET`, `AUTH0_CALLBACK_URL=http://localhost:5173/auth/callback`, `NEO4J_URI`, `NEO4J_USERNAME`, `NEO4J_PASSWORD` y `NEO4J_DATABASE`. Lista de nombres en `backend/.env.example`.
- [ ] P-8. `NODE_ENV` no es `production` (cookies sin `Secure` en `http://localhost`).
- [ ] P-9. La consola, el historial del shell y las capturas no contendrán cookies, códigos de autorización ni tokens: las peticiones forzadas se hacen desde la consola del navegador (§7), que usa la cookie `HttpOnly` sin exponerla.

### 2.3 AuraDB

- [ ] P-10. La instancia es `MapaTI-Development` (la de las campañas anteriores) y está en marcha en la consola de Aura. Se confirma el identificador de instancia **en la consola de Aura**, sin imprimir la URI completa.
- [ ] P-11. `npm run db:check` (solo lectura) responde y muestra Neo4j **5.27** (`5.27-aura`). Si la versión es otra, se detiene la campaña.
- [ ] P-12. Línea base de solo lectura (Anexo A, consultas Q-1 a Q-4): número de nodos por etiqueta, restricciones e índices actuales, ninguna `UserAccount` ni `AuditEvent`. Se guarda el resultado en la evidencia.
- [ ] P-13. Q-2 no muestra ninguna restricción o índice con los nombres de v0.4 ni equivalentes con otro nombre (si existen, `db:init` lo detectará como conflicto y no creará nada).

### 2.4 Auth0 (configurado por quien administra el tenant)

- [ ] P-14. Tenant de **desarrollo**; aplicación *Regular Web Application* `MapaTI (desarrollo)`.
- [ ] P-15. Allowed Callback URLs = `http://localhost:5173/auth/callback`; Allowed Logout URLs = `http://localhost:5173/login`; Allowed Web Origins y CORS vacíos.
- [ ] P-16. Grant Types: Authorization Code (sin Implicit ni Refresh Token); método de autenticación **Client Secret (Post)**.
- [ ] P-17. RP-Initiated Logout activo: `https://<dominio>/.well-known/openid-configuration` incluye `end_session_endpoint`, y su `issuer` coincide exactamente con `AUTH0_ISSUER`.
- [ ] P-18. *Disable Sign Ups* activado en la conexión de base de datos (nadie puede registrarse por su cuenta).
- [ ] P-19. Cuatro usuarios de prueba creados en Auth0 (Admin, Operator, Viewer, Sin cuenta), con contraseñas guardadas fuera del repositorio. Se anotan sus `user_id` (`auth0|…`): son identificadores, no secretos.

### 2.5 Entorno local

- [ ] P-20. Puertos 3000 y 5173 libres. Detener cualquier `vite preview` o servidor anterior en 5173 (Vite usa `strictPort`; Auth0 solo acepta `localhost:5173`).
- [ ] P-21. Se abre la aplicación como `http://localhost:5173` (no `127.0.0.1`: la cookie y la URL de retorno son de ese origen).
- [ ] P-22. Navegador en ventana privada nueva para cada rol (o perfiles separados), con las herramientas de desarrollo abiertas (pestaña Red).

## 3. Fase A: verificación de Auth0 (sin escribir)

| # | Prueba | Resultado esperado |
|---|---|---|
| A-1 | Backend arrancado (`npm start` en `backend/`), frontend (`npm run dev` en `frontend/`). Abrir `http://localhost:5173/` | Redirige a `/login?returnTo=%2F`. |
| A-2 | «Iniciar sesión» | Navega a `/auth/login` y de ahí a la página de Auth0 del tenant de desarrollo (no a `/login?error=not_configured`). |
| A-3 | En la pestaña Red, la petición a `/authorize` | Lleva `response_type=code`, `code_challenge_method=S256`, `state`, `nonce` y `redirect_uri=http://localhost:5173/auth/callback`. |
| A-4 | Cancelar y volver | Sin sesión; ningún dato protegido visible. |

Después de A-4 se **detiene el backend** (necesario para las fases B y C).

## 4. Fase B: esquema del modelo v0.4 (`db:init`)

Requisitos: preflight completo, backend detenido.

1. Consultas de solo lectura Q-1 y Q-2 (Anexo A) y guardado del resultado.
2. En `backend/`: `npm run db:init`.
3. Resultado esperado:
   - ningún conflicto;
   - creadas como máximo `user_account_id_unique`, `user_account_identity_unique`, `audit_event_id_unique`, `audit_event_actor_id`, `audit_event_occurred_at` y `audit_event_resource` (las cuatro restricciones de v0.3 ya existen y se reportan como existentes);
   - mensaje final: «Las 7 restricciones y los 3 índices están verificados» y código de salida 0.
4. Q-2 de nuevo: las 7 restricciones y los 3 índices aparecen; los índices en estado `ONLINE` con `populationPercent = 100`.
5. Q-1 de nuevo: el número de nodos y relaciones no ha cambiado.
6. Ejecutar `npm run db:init` otra vez: «No hay restricciones ni índices que crear» y la misma verificación (idempotencia).

**Parada:** cualquier conflicto (el script no crea nada y sale con código 1), cualquier elemento «no verificado», un índice que no llega a `ONLINE` o un cambio en Q-1. No se borra ni se renombra nada del esquema sin autorización.

**Marcha atrás:** el cambio es aditivo. Si hubiera que revertirlo, se eliminarían solo las seis piezas nuevas con `DROP CONSTRAINT <nombre>` / `DROP INDEX <nombre>`, con autorización expresa y antes de registrar cuentas.

## 5. Fase C: registro de las cuentas

Requisitos: fase B superada, **backend detenido** (el script se niega a escribir si el backend responde).

1. Simulación (no conecta con Neo4j), en `backend/`, una por cuenta:

   ```
   npm run users:create -- --subject "auth0|<id admin>"    --role admin    --display-name "Administrador MapaTI"
   npm run users:create -- --subject "auth0|<id operator>" --role operator --display-name "Operador MapaTI"
   npm run users:create -- --subject "auth0|<id viewer>"   --role viewer   --display-name "Consulta MapaTI"
   ```

   Comprobar que muestran el `issuer` esperado (el de `AUTH0_ISSUER`), el `subject`, el nombre y el rol, y terminan con «Simulación: no se ha conectado con Neo4j ni se ha escrito nada».
2. Registro, **primero el admin** (la primera cuenta de una base sin administradores debe ser `admin`): repetir la orden del admin con `--apply`. Anotar el id devuelto.
3. Repetir con `--apply` para operator y viewer.
4. Repetir una de las órdenes con `--apply`: conflicto, código 1, sin cambios (Q-5).
5. **No** registrar al usuario «Sin cuenta».
6. Comprobación de solo lectura (Q-5, Q-6): tres cuentas activas con los roles esperados; tres `AuditEvent` `user.created`, `actorId = 'system'`, `resourceType = 'UserAccount'`, `resourceId` = id de cada cuenta, sin `requestId`.

**Parada:** un `issuer` distinto del esperado, un rol o nombre incorrecto, más o menos de tres eventos `user.created`.

## 6. Fase D: pruebas de autenticación

Arrancar backend y frontend. Cada caso en una ventana privada nueva.

| # | Caso | Resultado esperado |
|---|---|---|
| D-1 | Admin inicia sesión desde `/elements?kind=server` | Vuelve a `/elements?kind=server`; barra superior «Administrador MapaTI · Administrador». |
| D-2 | Cookie de sesión (Aplicación → Cookies) | `mapati_session`: `HttpOnly`, `SameSite=Lax`, `Path=/`, de sesión; `mapati_login` ya no existe. `document.cookie` no la muestra. |
| D-3 | Almacenamiento del navegador | `localStorage` y `sessionStorage` vacíos; ninguna URL contiene `code_verifier`, `id_token` ni `access_token`. |
| D-4 | Usuario «Sin cuenta» inicia sesión | `/login?error=not_registered` («Acceso no autorizado»); sin cookie de sesión. |
| D-5 | `GET /api/me` (pestaña Red) para cada rol | `{ id, displayName, role, permissions }` con los permisos de §7.1; sin email, `issuer` ni `subject`. |
| D-6 | «Cerrar sesión» | `POST /auth/logout` → Auth0 (`end_session_endpoint`) → `/login`; cookie eliminada; «Atrás» no muestra datos. |
| D-7 | Sin sesión, `fetch('/api/elements')` en la consola | `401 UNAUTHENTICATED`. |
| D-8 | Reiniciar el backend con una sesión abierta | La siguiente acción lleva a `/login` (sesiones en memoria). |
| D-9 | *(Opcional, DI-3)* Cuarta cuenta registrada y desactivada en Neo4j durante una sesión abierta | La siguiente petición responde 401 y un nuevo inicio de sesión da `account_disabled`. |

## 7. Fase E: pruebas de permisos

### 7.1 Permisos esperados (de `backend/src/security/policy.js`)

| Rol | Permisos |
|---|---|
| `viewer` | `elements:read`, `impact:run`, `incidents:read`, `technicians:read`, `dashboard:read` |
| `operator` | viewer + `system:health`, `elements:write`, `elements:lifecycle`, `relationships:write`, `incidents:write`, `incidents:transition`, `incidents:assign`, `technicians:read-contact` |
| `admin` | operator + `incidents:delete`, `technicians:write`, `technicians:lifecycle`, `audit:read`, `users:admin` |

### 7.2 Casos

Las peticiones «forzadas» se hacen en la consola del navegador, con la sesión del rol:

```js
fetch('/api/technicians', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'INT-SEC-forzado' }) })
  .then(async (r) => console.log(r.status, await r.json()));
```

| # | Rol | Caso | Resultado esperado |
|---|---|---|---|
| E-1 | Admin | Crear técnicos `INT-SEC-Técnico` (`int-sec-tecnico@example.invalid`) e `INT-SEC-Técnico-2` (`int-sec-tecnico-2@example.invalid`) | 201; aparecen con email. |
| E-2 | Admin | Navegación | Incluye «Auditoría»; indicador Neo4j visible. |
| E-3 | Operator | Crear elementos `INT-SEC-Servidor` e `INT-SEC-App`, dependencia App → Servidor, conexión entre ambos | 201 en cada paso. |
| E-4 | Operator | Incidente `INT-SEC-Incidente` sobre `INT-SEC-Servidor`: iniciar, asignar `INT-SEC-Técnico`, resolver | 200 en cada paso; no aparece «Eliminar». |
| E-5 | Operator | `/technicians` | Columna Email visible; sin «Registrar técnico» ni edición. |
| E-6 | Operator | URL `/technicians/new` y `/audit` | Pantalla «No tiene permiso para acceder a esta página». |
| E-7 | Operator | Forzado: `POST /api/technicians` y `DELETE /api/incidents/<id INT-SEC-Incidente>` | 403 `FORBIDDEN` en ambos; los datos no cambian. |
| E-8 | Viewer | Panel, elementos, relaciones, impacto, incidentes, técnicos | Todo legible; sin botones de escritura; sin indicador ni tarjeta Neo4j; **sin columna Email** y la respuesta de `/api/technicians` sin la propiedad `email`. |
| E-9 | Viewer | URL `/elements/new`, `/technicians/new`, `/audit` | Pantalla 403; sin peticiones a la API de la página. |
| E-10 | Viewer | Forzado: `POST /api/elements`, `PATCH /api/elements/<id INT-SEC-Servidor>`, `GET /api/audit-events`, `GET /api/health/neo4j` | 403 en todos. |
| E-11 | Admin | Eliminar `INT-SEC-Incidente-2` (registrado por el operator en F-2 y todavía `open`) | 204. |
| E-12 | — | Cambio de usuario en la misma ventana (admin → cerrar sesión → viewer) | El viewer no ve emails ni «Auditoría»; ningún dato del admin. |
| E-13 | *(Opcional, DI-3)* | Cambiar el rol de la cuarta cuenta con la sesión abierta | La siguiente petición aplica el rol nuevo; tras un 403 la interfaz se ajusta. |

## 8. Fase F: pruebas de auditoría

Para cada operación de §7 se comprueba con la página `/audit` (como admin) y con Q-7/Q-8:

| # | Comprobación | Resultado esperado |
|---|---|---|
| F-1 | Cada escritura correcta de E-1, E-3, E-4 y E-11 | Exactamente un evento `success` por operación, con la acción del catálogo (`technician.created`, `element.created`, `dependency.created`, `connection.created`, `incident.created`, `incident.started`, `incident.assigned`, `incident.resolved`, `incident.deleted`), `actorId` del usuario, `resourceId` correcto (dependencia `<dependiente>:<requerido>`, conexión con los UUID ordenados) y `requestId` igual a la cabecera `X-Request-Id` de la respuesta. |
| F-2 | Operator: registrar `INT-SEC-Incidente-2` (queda `open`), asignar `INT-SEC-Técnico`, asignar `INT-SEC-Técnico-2` y desasignar (antes de E-11) | `incident.created`, `incident.assigned`, `incident.reassigned` e `incident.unassigned`, uno por operación. |
| F-3 | Operaciones rechazadas por regla de negocio: repetir la misma dependencia y asignar el técnico ya asignado (ambas 409) | Ningún evento nuevo (Q-6/Q-7 antes y después). |
| F-4 | Intentos forzados de E-7 y E-10 (escrituras) | Un evento `authz.denied`, `outcome = denied`, por intento; `resourceId` solo cuando la URL lleva un UUID (`DELETE …/incidents/<id>`, `PATCH …/elements/<id>`), ausente en las creaciones. |
| F-5 | Lecturas denegadas de E-10 (`GET /api/audit-events`, `GET /api/health/neo4j`) y 401 de D-7 | Ningún evento. |
| F-6 | Lecturas (listados, detalle, impacto, `/audit`) | Ningún evento. |
| F-7 | Página `/audit` como admin | Orden descendente; nombres visibles («Operador MapaTI», «Consulta MapaTI», «Sistema (script de cuentas)»); **ningún email**; filtros por usuario, resultado `Denegado`, recurso, id y fechas que coinciden con Q-7; paginación con `limit=20`. |
| F-8 | Datos prohibidos (Q-9, Q-10) | Ningún evento con propiedades fuera de la lista, con `@` o con relaciones. |
| F-9 | Total de la campaña (Q-6) | Coincide con el número de operaciones correctas + intentos de escritura denegados + 3 `user.created`. |

La garantía de fallo cerrado (si el evento no se escribe, se revierte el cambio) **no** se fuerza contra AuraDB: está cubierta por las pruebas automatizadas (`run-write-audit.test.js`, `audited-writes.test.js`). F-3 comprueba en real que una operación revertida no deja evento.

## 9. Comprobaciones de seguridad

| # | Comprobación | Cómo | Esperado |
|---|---|---|---|
| S-1 | `.env` fuera del repositorio | `git status`, `git check-ignore backend/.env` | Ignorado; nunca mostrado. |
| S-2 | Sin secretos en el bundle | Buscar `AUTH0_CLIENT_SECRET`, `NEO4J_`, `neo4j+s://` en `frontend/dist` | Sin resultados. |
| S-3 | Sin secretos en registros | Revisar la salida del backend durante la campaña | Solo códigos de error; sin tokens, códigos de autorización, cookies, URI de Neo4j ni emails. |
| S-4 | Cookies | D-2 | `HttpOnly`, `SameSite=Lax`, sin `Domain`. |
| S-5 | CSRF por origen | `curl -X POST http://localhost:3000/api/elements` sin `Origin` (sin cookie) | 403 `ORIGIN_REJECTED` antes de autenticar. |
| S-6 | Sin sesión | D-7 | 401 en todo `/api` salvo `GET /api/health`. |
| S-7 | Denegación por defecto | E-7, E-10 | 403 sin revelar si el recurso existe. |
| S-8 | Email | E-8, F-8 | Nunca para `viewer`; nunca en incidentes ni en auditoría. |
| S-9 | Redirección abierta | `/login?returnTo=//evil.example` | El enlace de acceso no usa ese destino. |
| S-10 | Registro abierto | Intentar registrarse en la página de Auth0 | No disponible (P-18); aunque existiera, sin `UserAccount` → `not_registered`. |
| S-11 | Una sola instancia | Durante toda la campaña | Un solo backend; `users:create` solo con el backend detenido. |
| S-12 | Integridad del grafo | Q-1 al final | Solo los nodos `INT-SEC-…`, 3 `UserAccount` y los `AuditEvent` esperados son nuevos. |

## 10. Evidencia y cierre

- Se crea `docs/pruebas/evidencia-integracion-seguridad-v1.md` con: fecha, commit, versión de Neo4j, resultado de cada caso (OK/FALLO), salidas de `db:init` y de `users:create` (sin secretos), resultados de las consultas del Anexo A, capturas sin datos sensibles y desviaciones.
- Al terminar, los datos `INT-SEC-…` se desactivan por la API (DI-1); los eventos se conservan (DI-2).
- Con la campaña superada se actualizan los estados «pendiente» de: `docs/seguridad/README.md`, `auth0-setup-v1.md` (§6), `modelo-grafo-v0.4.md` (§1, §7), `api-autenticacion.md`, `api-audit.md` y el `README.md` raíz, y se informa en el PR #19.
- Criterio de éxito: todas las fases sin paradas; F-9 cuadra; S-1…S-12 en OK.

## Anexo A. Consultas de verificación (solo lectura)

Se ejecutan en la consola de Aura (*Query*) con `MapaTI-Development`. Son de solo lectura; no se ejecuta ninguna otra sentencia sin autorización.

```cypher
// Q-1 Línea base: nodos por etiqueta y relaciones por tipo
MATCH (n) RETURN labels(n) AS etiquetas, count(*) AS total ORDER BY total DESC;
MATCH ()-[r]->() RETURN type(r) AS tipo, count(*) AS total ORDER BY total DESC;

// Q-2 Esquema
SHOW CONSTRAINTS YIELD name, type, labelsOrTypes, properties RETURN name, type, labelsOrTypes, properties ORDER BY name;
SHOW INDEXES YIELD name, type, state, populationPercent, labelsOrTypes, properties, owningConstraint
RETURN name, type, state, populationPercent, labelsOrTypes, properties, owningConstraint ORDER BY name;

// Q-3 Cuentas y eventos existentes (antes de la fase B: 0 y 0)
MATCH (u:UserAccount) RETURN count(u) AS cuentas;
MATCH (a:AuditEvent) RETURN count(a) AS eventos;

// Q-4 Versión (también la muestra npm run db:check)
CALL dbms.components() YIELD name, versions, edition RETURN name, versions, edition;

// Q-5 Cuentas registradas (sin issuer ni subject en la evidencia)
MATCH (u:UserAccount) RETURN u.id, u.displayName, u.role, u.active, u.createdAt ORDER BY u.createdAt;

// Q-6 Eventos por acción y resultado
MATCH (a:AuditEvent) RETURN a.action, a.outcome, count(*) AS total ORDER BY a.action;

// Q-7 Últimos eventos (comparar con /audit)
MATCH (a:AuditEvent) RETURN a.occurredAt, a.actorId, a.action, a.resourceType, a.resourceId, a.outcome, a.requestId
ORDER BY a.occurredAt DESC, a.id DESC LIMIT 50;

// Q-8 Eventos de una petición concreta (parámetro: cabecera X-Request-Id)
:param requestId => '<uuid>';
MATCH (a:AuditEvent {requestId: $requestId}) RETURN a;

// Q-9 Propiedades fuera del contrato o con forma de email (esperado: 0 y 0)
MATCH (a:AuditEvent)
WHERE any(k IN keys(a) WHERE NOT k IN ['id','actorId','action','resourceType','resourceId','occurredAt','outcome','requestId'])
RETURN count(a) AS fueraDeContrato;
MATCH (a:AuditEvent) WHERE any(k IN keys(a) WHERE toString(a[k]) CONTAINS '@') RETURN count(a) AS conArroba;

// Q-10 AuditEvent sin relaciones (esperado: 0)
MATCH (a:AuditEvent)-[r]-() RETURN count(r) AS relaciones;
```
