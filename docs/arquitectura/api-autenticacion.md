# API de autenticación (Authentication Foundation V1)

## Objetivo y alcance

Autenticación real con **Auth0 mediante OpenID Connect**, con el backend Express como cliente confidencial (patrón BFF): el navegador nunca recibe tokens del proveedor, solo una cookie de sesión opaca `HttpOnly`. Las cuentas (`UserAccount`, modelo v0.4) son independientes de `Technician` y se registran solo con el script `users:create`.

**Estado:**

| Parte | Estado |
|---|---|
| Authentication Foundation (este documento) | **Implementada y probada** con un proveedor OIDC simulado (pruebas automatizadas y recorrido en navegador) |
| Inicio de sesión con Auth0 real | **Pendiente**: requiere configurar Auth0 (`docs/seguridad/auth0-setup-v1.md`) |
| Migración de `UserAccount` en AuraDB | **Pendiente** (`docs/modelo-datos/modelo-grafo-v0.4.md`, §7) |
| RBAC (`authorize(permiso)`, restricciones por rol) | **Implementado y probado** (RBAC V1, sección «Autorización por rol») |
| Audit Trail (`AuditEvent`) | **Implementado y probado** con dobles de Neo4j (`api-audit.md`); restricción e índices pendientes en AuraDB |

Cada endpoint exige además un permiso según el rol de la `UserAccount` (`docs/seguridad/permissions-matrix-v1.md`).

Código: `backend/src/auth/` (cliente OIDC, sesiones, transacciones, cookies, ruta de regreso), `backend/src/config/auth-config.js`, `backend/src/services/auth.service.js`, `backend/src/routes/auth.routes.js`, `backend/src/routes/me.routes.js`, `backend/src/middleware/authenticate.js`, `backend/src/middleware/same-origin.js`, `backend/src/security/` (permisos y `authorize`), `backend/src/create-app.js` (orden de montaje).

## Topología: mismo origen

El navegador solo habla con el origen de la aplicación (`FRONTEND_ORIGIN`, que hace de `APP_ORIGIN`):

- **Desarrollo**: `http://localhost:5173`. El servidor de Vite reenvía `/api` y `/auth` al backend (`http://localhost:3000`, o `MAPATI_BACKEND_URL`) sin cambiar `Host` ni `Origin`.
- **Producción**: un proxy inverso sirve los estáticos del frontend y reenvía `/api` y `/auth` al backend. No se asume ningún proveedor de alojamiento.

El frontend usa rutas relativas (`/api/...`, `/auth/...`) con `credentials: 'same-origin'`. Ya no existe `VITE_API_BASE_URL`. CORS se mantiene con el origen configurado solo para herramientas de desarrollo; la protección de la API **no depende de CORS**.

## Rutas

### `GET /auth/login`

Inicia el flujo Authorization Code + PKCE.

- Parámetro opcional `returnTo`: ruta interna a la que volver tras iniciar sesión. Solo se admiten rutas relativas de la aplicación (empiezan por una única `/`, sin `//`, `\`, caracteres de control ni esquema, ≤ 512 caracteres, y no apuntan a `/login`, `/auth` ni `/api`); cualquier otro valor se sustituye por `/`. Así no hay redirecciones abiertas.
- Genera `state`, `nonce` y `code_verifier` aleatorios y calcula `code_challenge` (S256). Los guarda en una **transacción en memoria** (10 minutos, un solo uso, máximo 1000 pendientes) junto con `returnTo`.
- Responde `302` al *authorization endpoint* de Auth0 con `response_type=code`, `scope=openid profile`, `redirect_uri`, `state`, `nonce`, `code_challenge` y `code_challenge_method=S256`. El `code_verifier` nunca va en la URL.
- Fija la cookie temporal de transacción (ver «Cookies»), que vincula la transacción con el navegador que inició el login.
- Errores (siempre `302` a `/login?error=<código>`): `not_configured`, `provider_unavailable` (descubrimiento OIDC fallido), `unavailable` (límite de transacciones).

### `GET /auth/callback`

Vuelta desde Auth0 (`?code=…&state=…`, o `?error=…`).

1. Lee y **borra siempre** la cookie de transacción; recupera y **consume** la transacción (caducada, ausente, de otro navegador o ya usada → `auth_failed`).
2. Compara el `state` recibido con el de la transacción.
3. `openid-client` intercambia el código (con `code_verifier` y el *Client Secret*) y valida el ID token: firma con el JWKS del emisor, `iss`, `aud`, `exp`, `iat`, `azp` y `nonce`. Cualquier fallo, o un `?error=` del proveedor → `auth_failed`.
4. Toma `iss` y `sub` de los claims **ya verificados** y busca la `UserAccount`:
   - inexistente → `not_registered` (no se crea ninguna cuenta);
   - `active = false` → `account_disabled`.
5. Actualiza `displayName` desde el claim `name` (o `nickname`; nunca un valor con forma de email) si cambió. Un fallo aquí no impide el inicio de sesión.
6. Destruye la sesión anterior de ese navegador, si la había (rotación), y crea una sesión nueva.
7. `302` a la ruta de regreso con la cookie de sesión. Los tokens del proveedor se descartan: no se guardan en el navegador, en memoria ni en Neo4j.

Errores: `302` a `/login?error=<código>`, sin cookie de sesión.

### `POST /auth/logout`

- Exige `Origin` igual a `FRONTEND_ORIGIN` (si no, `403`, ver «Mismo origen»). No exige sesión.
- Destruye la sesión local (si existe) y borra la cookie, **aunque el proveedor no responda**.
- Respuesta `200`:

  ```json
  { "status": "ok", "data": { "logoutUrl": "https://<tenant>/oidc/logout?client_id=…&post_logout_redirect_uri=http%3A%2F%2Flocalhost%3A5173%2Flogin" } }
  ```

  `logoutUrl` es el `end_session_endpoint` del descubrimiento OIDC (RP-Initiated Logout) o, si el tenant no lo publica, `https://<dominio del emisor>/v2/logout?client_id=…&returnTo=…`. El destino es siempre `<FRONTEND_ORIGIN>/login`: el cliente no puede elegirlo y el dominio es siempre el del emisor configurado. `null` si el proveedor no está configurado o no respondió; el frontend navega entonces directamente a `/login`.

### `GET /api/me`

Usuario de la sesión actual (detrás de `requireAuthenticated`):

```json
{ "status": "ok", "data": { "id": "6f1c…", "displayName": "Vera Consulta", "role": "viewer",
  "permissions": ["elements:read", "impact:run", "incidents:read", "technicians:read", "dashboard:read"] } }
```

`permissions` (desde RBAC V1) son los permisos efectivos del rol según `backend/src/security/policy.js`; el frontend los usa solo para ocultar acciones. No incluye `issuer`, `subject`, email, fechas ni el identificador de sesión. Sin sesión válida: `401`. Política: `authenticated()` (cualquier cuenta activa con un rol conocido).

### Códigos de error de `/login?error=`

| Código | Mensaje en la interfaz | Causa |
|---|---|---|
| `not_configured` | Inicio de sesión no disponible | Faltan o son inválidas las variables `AUTH0_*` (solo fuera de producción). |
| `not_registered` | Acceso no autorizado | Identidad válida sin `UserAccount`. No revela nada más sobre las cuentas. |
| `account_disabled` | Cuenta desactivada | `UserAccount.active = false`. |
| `provider_unavailable` | Proveedor no disponible | No se pudo contactar con Auth0 (descubrimiento). |
| `auth_failed` | No se pudo iniciar sesión | Transacción ausente, caducada, reutilizada o de otro navegador; `state`, `nonce`, PKCE o ID token inválidos; error devuelto por el proveedor. También para cualquier código desconocido. |
| `unavailable` | Servicio no disponible | Neo4j no respondió o se alcanzó un límite de sesiones o transacciones. |

Los registros del backend incluyen solo el código o nombre del error; nunca tokens, códigos de autorización, identificadores de sesión ni datos de la cuenta.

## Protección de `/api`

Orden de montaje (`create-app.js`):

1. `helmet`, `requestId` (UUID por petición, cabecera `X-Request-Id`) y CORS (origen único configurado).
2. `requireSameOrigin` en `/api` y `/auth`.
3. Rutas `/auth`.
4. `GET /api/health`: **única** ruta pública de `/api`.
5. `requireAuthenticated` sobre **todo** `/api` restante, montado antes que cualquier router de datos: una ruta nueva queda protegida por defecto y una ruta inexistente sin sesión responde `401` (no revela si existe).
6. `/api/me`, `/api/health/neo4j` y los routers de elementos, relaciones, impacto, incidentes, técnicos, panel y auditoría (`/api/audit-events`), cada ruta con su política (`authorize(permiso)`).

Una prueba recorre los archivos de `src/routes` y comprueba que cada ruta declarada está en la lista de rutas protegidas probadas o es pública a propósito; otra recorre el árbol de rutas de Express y exige una política declarada en cada una (`backend/test/app/authorization.test.js`).

### `requireAuthenticated`

En cada petición protegida:

1. Lee la cookie de sesión.
2. Busca la sesión en memoria y comprueba la caducidad por inactividad (30 min) y la absoluta (12 h).
3. Consulta la `UserAccount` en Neo4j (`executeRead`) y comprueba que existe y está activa. Una cuenta desactivada pierde el acceso **en su siguiente petición** (su sesión se destruye).
4. Fija `req.user = { id, displayName, role }`.
5. Registra la actividad (caducidad deslizante), salvo en `GET /api/health/neo4j`: la barra superior lo consulta automáticamente cada 30 s y no debe mantener viva una sesión sin uso.
6. Añade `Cache-Control: no-store`.

Sin sesión válida:

```http
HTTP/1.1 401 Unauthorized
Set-Cookie: mapati_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax

{ "status": "error", "code": "UNAUTHENTICATED", "message": "Sesión no válida o caducada. Inicie sesión de nuevo." }
```

Un fallo de Neo4j al consultar la cuenta no se convierte en `401`: llega al manejador de errores (`500` genérico).

### Autorización por rol (RBAC V1)

Después de `requireAuthenticated`, cada ruta declara su política como **primer** manejador:

- `authorize('permiso')`: el rol de `req.user` (leído de Neo4j en la petición) debe tener el permiso en `backend/src/security/policy.js`. Rol o permiso desconocido → denegado.
- `authenticated()`: solo `GET /api/me`.
- `publicAccess`: `/auth/*` y `GET /api/health`.

Los routers se crean con `createSecureRouter()`: una ruta cuyo primer manejador no sea una política responde siempre `403` (denegación por defecto). La decisión se toma **antes** de leer el recurso, así que un 403 no revela si existe.

```http
HTTP/1.1 403 Forbidden

{ "status": "error", "code": "FORBIDDEN", "message": "No tiene permiso para realizar esta operación." }
```

Un `403` en una escritura (`POST`, `PATCH`, `PUT`, `DELETE`) de un usuario autenticado registra un evento `authz.denied` (`api-audit.md`, §4). Matriz completa: `docs/seguridad/permissions-matrix-v1.md`. Los técnicos se devuelven sin `email` a quien no tiene `technicians:read-contact` (`viewer`).

### Health checks

| Ruta | Acceso | Respuesta |
|---|---|---|
| `GET /api/health` | Pública | `200 { "status": "ok", "service": "mapati-backend", "timestamp": "…" }`. Liveness mínima: sin versión, configuración, tiempo de ejecución ni datos de conexión (se eliminó `uptimeSeconds`). |
| `GET /api/health/neo4j` | Sesión válida y `system:health` (admin, operator) | Como antes: `200 { status, neo4j: 'connected', server, timestamp }` o `503`. Sin sesión: `401`; `viewer`: `403`. |

## Mismo origen (CSRF)

- Todo método distinto de `GET`, `HEAD` y `OPTIONS` en `/api` y `/auth` exige la cabecera `Origin` **exactamente igual** a `FRONTEND_ORIGIN`. Sin `Origin`, o con otro: `403 { "status": "error", "code": "ORIGIN_REJECTED", "message": "Origen de la solicitud no permitido." }`, antes de autenticar y de llegar a cualquier servicio.
- No se usan `Host` ni `X-Forwarded-Host` (los puede fijar el cliente). No se admite `Referer` como alternativa: los navegadores actuales envían `Origin` en estas peticiones.
- `SameSite=Lax` complementa la comprobación, no la sustituye. Ningún `GET` modifica estado.
- El callback OIDC (`GET`) se protege por separado con `state`, `nonce`, PKCE y la cookie de transacción.

## Sesiones

| Aspecto | Valor |
|---|---|
| Almacenamiento | `Map` en memoria del proceso (`SessionStore`). Sin Redis, base de datos ni persistencia. **Reiniciar el backend cierra todas las sesiones.** Una sola instancia. |
| Contenido | `id`, `userAccountId`, `createdAt`, `lastActivityAt`, `expiresAt`. Ningún token del proveedor. |
| Identificador | 256 bits aleatorios (`crypto.randomBytes(32)`, base64url). Solo viaja en la cookie: nunca en JSON ni en registros. |
| Inactividad | 30 minutos (deslizante; ver la excepción de `/api/health/neo4j`). |
| Absoluta | 12 horas desde la creación, aunque haya actividad. |
| Límite por cuenta | 5 sesiones; al crear la sexta se descarta la más antigua de esa cuenta. |
| Límite global | 10 000 sesiones; al alcanzarlo (tras retirar las caducadas) se rechazan inicios de sesión nuevos (`unavailable`). |
| Limpieza | Cada minuto (temporizador `unref`), además de la comprobación en cada petición. |
| Transacciones de login | 10 minutos, un solo uso, máximo 1000 pendientes. |

Los valores son constantes de `backend/src/auth/session-store.js` y `login-transactions.js` (configurables por código, sin variables de entorno), según `auth-architecture-v1.md`, §4.

## Cookies

| Cookie | Desarrollo | Producción (`NODE_ENV=production`) | Atributos | Caducidad |
|---|---|---|---|---|
| Sesión | `mapati_session` | `__Host-mapati_session` | `HttpOnly`, `SameSite=Lax`, `Path=/`, sin `Domain`; `Secure` en producción | Cookie de sesión del navegador (sin `Max-Age`); la caducidad real la decide el servidor |
| Transacción OIDC | `mapati_login` | `__Host-mapati_login` | Iguales | `Max-Age=600` (10 min); se borra en el callback |

Contienen solo identificadores aleatorios: ni datos personales, ni roles, ni tokens. El prefijo `__Host-` obliga al navegador a exigir `Secure`, `Path=/` y ausencia de `Domain`. En `http://localhost` no se puede usar, por eso solo se aplica en producción.

## Configuración

Variables del backend (`backend/.env.example`; guía en `docs/seguridad/auth0-setup-v1.md`): `FRONTEND_ORIGIN`, `AUTH0_ISSUER`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET`, `AUTH0_CALLBACK_URL`.

- **Desarrollo**: con variables ausentes o inválidas el backend arranca, avisa con los **nombres** de las variables y `/auth/login` responde `not_configured`. La API sigue exigiendo sesión: sin proveedor no hay forma de entrar.
- **Producción**: una configuración incompleta o inválida impide el arranque.

Dependencia nueva: `openid-client` 6.x (6.9.1), cliente OIDC certificado; el proyecto ya es ESM y Node ≥ 24, así que se importa directamente. Ningún SDK de Auth0.

## Frontend

- `/login` (pública): marca, descripción, botón «Iniciar sesión» (navega a `/auth/login?returnTo=…`, sin formulario de credenciales) y mensaje según `?error=`.
- Estado de sesión con TanStack Query (clave `['auth', 'me']`, `GET /api/me` una vez al cargar, sin sondeo). Nada se guarda en `localStorage` ni `sessionStorage`.
- `RequireAuth` envuelve todas las páginas funcionales: estado de carga mientras se consulta `/api/me`; sin sesión, `Navigate` a `/login?returnTo=<ruta actual>`; error de red, aviso con reintento.
- Un `401` de cualquier petición marca la sesión como cerrada; `RequireAuth` lleva a `/login` una sola vez (la pantalla de login no hace peticiones protegidas ni vuelve a consultar `/api/me`), así que no hay bucles. Las mutaciones nunca se reintentan.
- «Cerrar sesión» (barra superior): `POST /auth/logout`; después, aunque falle, se cancelan y eliminan de la caché todas las consultas de datos y se marca la sesión como cerrada; se navega a `logoutUrl` (Auth0 vuelve a `/login`) o directamente a `/login`.
- Restricciones por rol (RBAC V1): `can(user, permiso)` con los `permissions` de `/api/me`; navegación y acciones ocultas sin permiso; cada página protegida por `RequirePermission` (una URL escrita a mano muestra la pantalla «No tiene permiso para acceder a esta página», sin peticiones). Si cambia el usuario de la sesión se eliminan los datos en caché del anterior; un `403` vuelve a consultar `/api/me`. Detalle en `frontend.md`.

## Pruebas

- Backend (`npm test`): cliente OIDC real (`openid-client`) contra un **proveedor OIDC simulado** en memoria (descubrimiento, JWKS, *token endpoint* con PKCE): login, `state`, `nonce`, PKCE, firma, `aud`/`iss`, caducidad, código o callback reutilizado, identidad desconocida, cuenta desactivada, error del proveedor, descubrimiento caído, configuración ausente; sesiones (caducidades, límites, limpieza, rotación, logout); `UserAccount` (alta, duplicados, roles, `displayName`, sin credenciales); protección de los 33 endpoints de datos más `/api/me`, `/api/health/neo4j` y `/api/audit-events`; matriz rol × endpoint completa y eventos `authz.denied` (`authorization.test.js`); mismo origen; cookies en desarrollo y producción; cobertura de rutas. Las sesiones de prueba se obtienen con el flujo real o creándolas en el almacén: no existen rutas especiales de prueba.
- Frontend (`npm test`): login, mensajes de error, carga inicial, usuario autenticado y no autenticado, 401, logout y limpieza de caché, rutas protegidas, regreso a la ruta interna, protección frente a bucles; por rol: navegación, acciones visibles, pantalla 403, email de técnicos, cambio de usuario y 403 que refresca el rol (`Rbac.test.jsx`).
- Navegador: recorrido en Edge sin interfaz sobre el build de producción, con el backend real (`createApp`) y el proveedor simulado. No es una prueba con Auth0.

## Limitaciones

- Los permisos son fijos por rol (código); no hay pantallas ni endpoints para cambiar roles o estados de cuentas.
- Sesiones en memoria: un reinicio las cierra; una sola instancia del backend.
- La cuenta se consulta en Neo4j en cada petición protegida (sin caché): si Neo4j no responde, las peticiones protegidas fallan con `500`.
- Inicio de sesión con Auth0 real y migración de `UserAccount` en AuraDB pendientes.
