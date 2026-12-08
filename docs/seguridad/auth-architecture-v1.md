# Arquitectura de autenticación V1

**Estado: diseño; alcance académico de la fase 1 implementado (Authentication Foundation V1).** El BFF con OIDC, las sesiones en memoria, `UserAccount`, el script de cuentas, `GET /api/me` y la protección de `/api` están en el código y probados con un proveedor OIDC simulado; la configuración y la prueba con Auth0 real y la migración en AuraDB están pendientes. RBAC (fase 2) y auditoría (fase 3) también están implementados en el código (`permissions-matrix-v1.md`, §5.1; `audit-trail-architecture-v1.md`, §9). Diferencias entre este diseño y lo implementado: §11. Decisiones formales en `adr-001-arquitectura-seguridad-v1.md`.

**Alcance académico** (`README.md`): Auth0 Free con OIDC y patrón BFF (§4), sesiones en memoria (§4, §6), cuentas dadas de alta por script con (`issuer`, `subject`) (`propuesta-modelo-v0.4.md`). MFA y passkeys obligatorias (§3.1), invitaciones, recuperación administrativa avanzada (§8) y la comparativa de §3.2 se conservan como análisis y **mejoras futuras**.

Convenciones: **H** hecho verificado (código o documentación oficial, con fuente y fecha de consulta 2026-12-07) · **I** inferencia · **R** recomendación · **NV** no verificado (debe confirmarse en el *spike* de selección para producción o, si afecta a la demostración, en la fase 1).

## 1. Principios

1. **MapaTI no gestiona contraseñas.** Inicio de sesión, recuperación, MFA y bloqueo por intentos los hace un proveedor de identidad (IdP) con OpenID Connect (OIDC). Sin criptografía propia.
2. **Identidad ≠ autorización.** El IdP dice *quién es* (`iss` + `sub`); MapaTI decide *qué puede hacer* (rol en su propia cuenta de usuario). Los roles no viven en metadatos del IdP.
3. **Ningún token en almacenamiento persistente del navegador**: ni `localStorage` ni `sessionStorage`.
4. **Independencia del proveedor en el código**: el backend habla OIDC estándar, no el SDK propietario de un IdP. Cambiar de proveedor es configuración más migración de cuentas, no reescritura.
5. **Compatible con una sola instancia** del backend y con la cola global de escritura.

## 2. Separación entre `Technician` y cuenta de usuario (obligatoria)

`Technician` (modelo v0.3) representa a quien **atiende** incidentes. Una **cuenta de usuario** (`UserAccount`, propuesta v0.4) representa a quien **accede** a MapaTI. Son entidades distintas, con ciclos de vida distintos:

| | `Technician` | `UserAccount` |
|---|---|---|
| Propósito | Responsable asignable a incidentes | Acceso a la aplicación |
| Alta | Un `admin` lo registra (API actual) | Script de cuentas (alcance académico); invitación como mejora futura |
| Baja | `active: false` (conserva asignaciones) | `active: false` (efecto inmediato en el acceso) |
| Datos | nombre, especialidad, email de contacto | `issuer` y `subject` del IdP, nombre visible, rol, activa (sin email ni contraseña) |
| Existe sin la otra | Sí (técnico externo sin acceso) | Sí (gestor que no atiende incidentes) |

Vínculo **opcional** 0..1 ↔ 0..1: `(:UserAccount)-[:REPRESENTS]->(:Technician)` (propuesta v0.4, `propuesta-modelo-v0.4.md`). Usos futuros: «mis incidentes asignados», preseleccionar al técnico. Reglas:

- Desactivar la cuenta **no** desactiva al técnico, ni al revés.
- **No** se vinculan automáticamente (p. ej. por coincidir nombre o email): lo hace explícitamente el script de cuentas (reglas completas en `propuesta-modelo-v0.4.md`, §4).
- No se modifica el modelo v0.3 en esta fase.

## 3. Comparativa de proveedores

Fuentes oficiales consultadas el 2026-12-07 (comparativa inicial y revisión de Auth0 y Supabase del mismo día); las cifras pueden cambiar.

| Criterio | Supabase Auth | Clerk | Auth0 | Keycloak (autoalojado) | ZITADEL |
|---|---|---|---|---|---|
| Plan gratuito | 50 000 MAU; 2 proyectos activos; **proyectos gratuitos se pausan tras 1 semana de inactividad** (H, supabase.com/pricing) | Hobby: 50 000 MRU por app; sin MFA, sin bloqueo de usuarios, sesión fija de 7 días (H, clerk.com/pricing) | 25 000 MAU; **passkeys incluidas**; «Pro MFA Factors» **no disponibles**; gestión de roles no disponible (H, auth0.com/pricing) | Software libre, sin licencia (Apache-2.0, H) | Nube: 100 usuarios activos **diarios** (H, zitadel.com/pricing) |
| Primer plan de pago | Pro desde 25 USD/mes, 100 000 MAU incluidos y después 0,00325 USD/MAU (H) | Pro 25 USD/mes (20 anual), 0,02 USD/MRU de 50 001 a 100 000 (H) | Essentials B2C desde 35 USD/mes con 500 MAU, incluye Pro MFA Factors; B2B desde 150 USD/mes (H) | Coste de infraestructura: servidor + BD relacional (I) | PRO 100 USD/mes (H) |
| Integración con Express | Verificación local por JWKS (`…/auth/v1/.well-known/jwks.json`) con claves asimétricas ES256/RS256; HS256 «no recomendado» (H, docs/auth/jwts y signing-keys) | `@clerk/express` (`clerkMiddleware`, `getAuth`) o verificación sin red con clave pública; RS256 (H) | `express-oauth2-jwt-bearer` (issuer + audience, JWKS por descubrimiento); Auth0 recomienda `@auth0/auth0-express-api` para proyectos nuevos (H) | OIDC estándar (cualquier biblioteca OIDC certificada) (I) | OIDC estándar, certificado (H, repositorio) |
| Flujo para la web | supabase-js con PKCE; `@supabase/ssr` para cookies en beta e «inestable» (H). Por separado, **OAuth 2.1 Server (beta)**: proveedor OIDC con Authorization Code + PKCE obligatorio, clientes confidenciales y discovery (H, §3.2) | SDK propio; cookie `__session` en mismo origen o cabecera `Authorization` (H) | Authorization Code + PKCE; el SDK SPA guarda tokens **en memoria por defecto** (H) | Authorization Code + PKCE (`pkceMethod: 'S256'` por defecto en su adaptador JS, H) | OIDC + PKCE (I) |
| Renovación | Refresh token de un solo uso; reutilización fuera de 10 s termina la sesión (H) | Token de sesión «de vida corta» renovado por el SDK (H; duración exacta NV) | Rotación con detección de reutilización: invalida la familia (H) | «Revoke Refresh Token» configurable (H) | NV |
| MFA | TOTP gratuito y activado por defecto en todos los proyectos; MFA por teléfono no incluida en Free y de pago en Pro (75 USD/mes el primer proyecto) (H) | Solo Pro/Business (H) | Passkeys en todos los planes (autenticación fuerte de primer factor, no un factor MFA). «Pro MFA Factors» solo desde Essentials. Qué factores MFA hay en Free: no lo indica la documentación (NV) (H) | OTP y WebAuthn (H) | OTP, U2F, passkeys (H) |
| Invitación | `inviteUserByEmail` (solo servidor) (H) | Invitaciones de organización en complemento B2B gratuito (H) | NV en las páginas consultadas | Acciones requeridas y email de restablecimiento (H) | NV |
| Desactivar cuentas | `ban_duration` (H); si revoca sesiones abiertas: NV | Bloqueo solo Pro/Business (H) | NV | Revocación por fecha; cerrar sesiones **no** revoca access tokens ya emitidos (H) | NV |
| Roles | Hook de claims personalizado (Free/Pro, H) | Roles de organización; personalizados con complemento (H) | No en Free (H) | Roles de realm y de cliente (H) | RBAC (H) |
| Correo | Proveedor integrado: 2 mensajes/hora, solo a direcciones preautorizadas del equipo, «not meant for production use» → SMTP propio obligatorio (H) | NV | NV | SMTP propio (H) | NV |
| Autoalojamiento | Posible (Docker); servidor `supabase/auth` con licencia MIT (H) | No documentado (NV) | Solo «Private Deployment» en Enterprise (H) | Sí: requiere BD relacional (PostgreSQL, MySQL…), HTTPS obligatorio; ~1250 MB de RAM base por pod según su guía (H) | Sí: PostgreSQL ≥ 14, ~512 MB (H); AGPL-3.0 (H) |
| Dependencia del proveedor | Baja (salida autoalojable MIT) | Alta (SDK y modelo propietarios) | Media-alta (OIDC estándar, pero sin salida autoalojada) | Ninguna | Baja |
| Complejidad operativa | Baja (gestionado) | Baja | Baja | **Alta** (servidor, BD, copias, actualizaciones, HTTPS) | Media (nube) / alta (autoalojado) |
| Compatible con backend de una instancia | Sí (verificación local) | Sí | Sí | Sí, pero añade otro servicio con estado | Sí |

Valoración (I/R):

- **Clerk**: descartado para MapaTI. MFA y bloqueo de usuarios solo de pago, y el modelo es propietario (SDK de UI y sesiones propios); maximiza la dependencia.
- **Keycloak**: la opción más completa y sin coste de licencia, pero añade un servidor con estado, una base relacional y su operación. Para un piloto pequeño es la mayor carga operativa. Queda como **ruta de salida** si el coste o la dependencia de un SaaS dejan de ser aceptables (el diseño OIDC lo permite sin reescribir el backend).
- **ZITADEL nube**: el límite gratuito es diario (100 DAU) y el primer plan cuesta 100 USD/mes; licencia AGPL si se autoaloja. Sin ventaja clara frente a las otras dos gestionadas.
- **Supabase Auth**: mejor relación coste/funciones (TOTP gratis, servidor MIT autoalojable) y, con su **OAuth 2.1 Server**, un proveedor OIDC utilizable por nuestro backend como cliente confidencial (§3.2). En contra para este diseño: el OAuth Server está en beta; la pantalla de inicio de sesión y de consentimiento la construye y aloja el propio proyecto con supabase-js, lo que reintroduce tokens en el navegador en esa pantalla (§3.2); el plan Free pausa los proyectos tras una semana de inactividad; el correo integrado no sirve para producción.
- **Auth0**: OIDC estándar de referencia (Authorization Code + PKCE, clientes confidenciales, rotación con detección de reutilización), páginas de inicio de sesión alojadas por el proveedor, sin pausa documentada en Free y suficiente para un piloto (25 000 MAU), con passkeys incluidas. En contra: «Pro MFA Factors» no incluidos en Free; **una conexión con passkeys debe mantener también las contraseñas** (§3.1); sin roles en Free (no los necesitamos: los roles de MapaTI son propios y no dependen de los de Auth0); sin autoalojamiento.

**Recomendación provisional (R, decisión D-1, pendiente):** **Auth0 Free para el piloto**, integrado **solo mediante OIDC estándar** desde el backend (patrón BFF, §4), **condicionado** a demostrar en un *spike* que se puede exigir passkey a las cuentas `admin` sin que una alternativa menos segura dé acceso administrativo (§3.1). Si no es posible: evaluar **Auth0 Essentials** (Pro MFA: exigir un factor fuerte a los administradores) o **Supabase Pro** (OAuth 2.1 Server + TOTP obligatorio para administradores) antes de elegir. La selección definitiva queda pendiente de ese *spike* real y aislado. Salida prevista en cualquier caso: Keycloak autoalojado u otro IdP OIDC, cambiando configuración y migrando cuentas.

**Decisión para el alcance académico (D-1, confirmada):** **Auth0 Free** como proveedor de la demostración, vía OIDC estándar desde el backend. No se exige MFA ni passkeys, así que la condición anterior y el *spike* de selección pasan a ser **evaluación para producción**. No se afirma que Free incluya Pro MFA. La fase 1 sí comprueba con un tenant de desarrollo el flujo OIDC completo (punto 2 de la lista siguiente).

*Spike* de selección para producción (**no realizado**; y en este trabajo no se han creado cuentas, registrado usuarios ni generado credenciales): un tenant/proyecto de prueba aislado y desechable, usuarios ficticios, sin datos ni credenciales de producción. Debe comprobar:

1. La política de passkeys para administradores de §3.1 (incluida la vía de recuperación y el registro de una passkey nueva tras entrar con contraseña).
2. El flujo BFF completo con `openid-client` (descubrimiento, PKCE, ID token, cierre de sesión).
3. El proveedor de correo y sus límites (prever SMTP propio).
4. Los límites de peticiones del inicio de sesión y la política de cuentas inactivas del plan.

### 3.1 Passkeys en Auth0 y cuentas administrativas

Hechos (H, auth0.com/pricing y docs de passkeys, *post-login trigger* y factores MFA, consultados 2026-12-07):

- **Passkey ≠ factor MFA.** Una passkey es un mecanismo de **autenticación fuerte de primer factor** (credencial FIDO resistente a *phishing* que sustituye a la contraseña al iniciar sesión). Los **«Pro MFA Factors»** son **segundos factores** que se añaden tras el primero. Free incluye passkeys; «Pro MFA Factors» figuran como «Not available» en Free e «Included» desde Essentials. El factor WebAuthn como MFA aparece dentro de esa familia de pago.
- Las passkeys se configuran **por conexión de base de datos**.
- «Database connections with passkeys enabled must also still have passwords enabled» y «Passkeys do not replace or invalidate a user's existing credentials»: **no se puede configurar una conexión solo con passkeys**; la contraseña sigue existiendo como alternativa.
- Las Actions *post-login* existen en todos los planes (Free: 5 «Actions + Forms»). Pueden inspeccionar `event.authentication.methods` (método `passkey`) y denegar el acceso con `api.access.deny(...)`. La documentación indica que esa detección requiere la conexión con passkeys y MFA habilitados; si eso es posible en Free es **NV**.

Consecuencia: **en Auth0 Free no se puede imponer «solo passkey» en el propio IdP.** Lo más que permite el diseño es un control compensatorio, a verificar en el *spike*:

1. Una Action *post-login* añade al ID token un claim propio con los métodos usados (p. ej. `https://mapati/auth_methods`).
2. **MapaTI** (que es quien conoce el rol, porque los roles son propios) rechaza en `/auth/callback` la sesión de una cuenta `admin` cuyo inicio de sesión no incluya `passkey`.
3. Riesgo abierto: si alguien entra con contraseña (p. ej. tras un restablecimiento por email) y el IdP le permite **registrar una passkey nueva** (registro progresivo), en el siguiente inicio de sesión superaría el control. Si el *spike* no demuestra que el registro de passkeys exige ya una passkey o un factor fuerte, el requisito «sin alternativa menos segura» **no se cumple** con Auth0 Free.

### 3.2 Supabase OAuth 2.1 Server y el BFF

Hechos (H, supabase.com/docs/guides/auth/oauth-server y subpáginas *getting started*, *OAuth flows*, *token security*; supabase.com/pricing; consultados 2026-12-07):

- Estado: «in beta and available on all Supabase plans», sin coste aparte; se habilita por proyecto.
- OIDC: «ID tokens (with `openid` scope), UserInfo endpoint, and OIDC discovery». Discovery en `https://<project-ref>.supabase.co/auth/v1/.well-known/openid-configuration` (y `…/oauth-authorization-server`); JWKS en `…/auth/v1/.well-known/jwks.json`. Los ID tokens exigen claves asimétricas (RS256/ES256): «ID token generation will fail with HS256». Validez de 1 hora.
- Authorization Code + **PKCE obligatorio** (OAuth 2.1); `code_challenge_method` S256 recomendado (también admite `plain`: el cliente debe usar S256).
- Clientes públicos y **confidenciales**; `token_endpoint_auth_method`: `client_secret_basic` (por defecto en confidenciales), `client_secret_post`, `none` (solo públicos).
- Refresh tokens emitidos a los clientes OAuth, que «may be rotated». Detección de reutilización para estos clientes: no documentada (NV).
- Ámbitos personalizados «not currently supported» (solo `openid`, `email`, `profile`, `phone`). No nos afecta: los roles son de MapaTI.
- **Pantalla de autorización/consentimiento**: la construye el proyecto. Supabase redirige a la «authorization path» configurada sobre la Site URL (p. ej. `https://example.com/oauth/consent?authorization_id=…`), y esa página usa supabase-js (`supabase.auth.oauth.getAuthorizationDetails`, `approveAuthorization`, `denyAuthorization`). El usuario **debe tener sesión de Supabase** en esa página: si no la tiene, se le lleva a una pantalla de inicio de sesión, también propia.
- TOTP «free to use and is enabled on all Supabase projects by default». Pro desde 25 USD/mes con 100 000 MAU y después 0,00325 USD/MAU; Free 50 000 MAU, 2 proyectos activos, «Free projects are paused after 1 week of inactivity». Correo integrado: solo direcciones preautorizadas, 2 mensajes/hora, «not meant for production use».

Por qué es más compleja con nuestro BFF (I):

- **Lado MapaTI, compatible**: el backend sería un cliente OIDC confidencial con `openid-client` (discovery, PKCE, `client_secret_basic`, validación del ID token por JWKS), igual que con Auth0. El estado beta de `@supabase/ssr` no interviene aquí.
- **Lado servidor de autorización, trabajo y superficie nuevos**: Supabase no aloja las pantallas de inicio de sesión, MFA, recuperación ni consentimiento. Hay que construirlas y operarlas con supabase-js, y en ellas el navegador **sí** mantiene una sesión de Supabase (access y refresh tokens). Es justo lo que el BFF quiere evitar en la aplicación. Mitigaciones posibles: alojar esas pantallas en un **origen separado** (p. ej. `auth.<dominio>`), sin código de MapaTI, con CSP estricta y sesión corta, para que un XSS en MapaTI no alcance esos tokens; o renderizarlas en servidor con `@supabase/ssr` (beta) para usar cookies `HttpOnly`.
- Resultado: Supabase Pro es viable y barato, pero exige construir y proteger un componente de autenticación propio y depende de una función en beta. Auth0 ofrece esas pantallas alojadas. Por eso Supabase queda como alternativa evaluable en el *spike*, no descartada.

## 4. Arquitectura recomendada: BFF con sesión en cookie HttpOnly

El backend Express actúa como **cliente OIDC confidencial** (Backend-for-Frontend). El navegador nunca ve tokens del IdP: solo una cookie de sesión opaca.

Por qué no tokens en la SPA (I): con tokens en memoria la sesión se pierde al recargar la página y la renovación silenciosa depende de cookies de terceros o de guardar el refresh token en el navegador; con `localStorage` un XSS roba la sesión durante días. El BFF elimina ambas cosas, y la CSRF que introduce se resuelve con mecanismos estándar (§7).

Bibliotecas (R, decisión D-3; no se instala nada en esta fase):

- `openid-client` (cliente OIDC certificado; descubrimiento, PKCE, intercambio del código, validación del ID token por JWKS, `iss`, `aud`, `nonce`, `exp`). Una sola dependencia nueva para la autenticación, con su dependencia `jose`.
- Identificadores de sesión: `crypto.randomBytes(32)` de Node (sin dependencias). No se cifra nada a mano.
- Se evalúa en la fase 1 si se añade un parser de cookies o se usa el paquete `cookie`, que ya llega con Express (preferible declararlo explícitamente si se usa).

```mermaid
sequenceDiagram
  autonumber
  participant N as Navegador (SPA)
  participant B as Backend MapaTI (BFF)
  participant I as IdP (OIDC)
  N->>B: GET /api/me (sin cookie)
  B-->>N: 401
  N->>B: GET /auth/login?returnTo=/incidents
  B->>B: genera state, nonce, code_verifier (PKCE) en una transacción de login (10 min)
  B-->>N: 302 a /authorize del IdP (code_challenge S256)
  N->>I: Inicio de sesión (+ MFA)
  I-->>N: 302 a /auth/callback?code&state
  N->>B: GET /auth/callback
  B->>I: POST /token (code + code_verifier + credencial del cliente)
  I-->>B: ID token (+ access token)
  B->>B: valida ID token (firma JWKS, iss, aud, nonce, exp)
  B->>B: busca UserAccount por (iss, sub); invitada → activa; inexistente o desactivada → acceso denegado
  B->>B: crea sesión (id aleatorio) y descarta los tokens del IdP
  B-->>N: 302 a returnTo + Set-Cookie sesión HttpOnly Secure SameSite=Lax
  N->>B: GET /api/... (cookie)
  B->>B: sesión válida → cuenta activa → rol → authorize(permiso)
```

### Flujos

| Flujo | Diseño |
|---|---|
| **Inicio de sesión** | Diagrama anterior. `returnTo` solo admite rutas relativas de la propia aplicación (evita redirección abierta). |
| **Cierre de sesión** | `POST /auth/logout` (con protección CSRF): borra la sesión del servidor, expira la cookie, responde con la URL de cierre del IdP (`end_session_endpoint`) para cerrar también la sesión SSO. El frontend limpia la caché de TanStack Query. |
| **Recuperación de contraseña** | En la página del IdP («¿Olvidó su contraseña?»). MapaTI no interviene ni ve contraseñas. |
| **Alta de cuentas (alcance académico)** | Script de línea de comandos ejecutado por quien opera el servidor: crea la `UserAccount` con `issuer`, `subject` (copiado del panel de Auth0), nombre y rol; cambia rol o `active`; vincula o desvincula un técnico. Sin cuenta habilitada en MapaTI, el *callback* no crea sesión. Registro abierto desactivado en Auth0 si el plan lo permite. |
| **Invitación (mejora futura)** | Un `admin` crea la `UserAccount` en estado `invited` con email y rol. El usuario recibe un enlace (fase 1: email del IdP o enviado manualmente; más adelante, API de gestión del IdP) y se registra o inicia sesión en el IdP. En el primer inicio de sesión, si el IdP marca el email como verificado y coincide con una invitación pendiente, se vincula `(iss, sub)` a esa cuenta y pasa a `active`. Registro abierto en el IdP desactivado cuando el plan lo permita; aunque no lo esté, sin invitación no hay cuenta en MapaTI y el acceso se deniega. |
| **Renovación** | La sesión de MapaTI se renueva por actividad (caducidad deslizante). No se guardan refresh tokens del IdP: al alcanzar la caducidad absoluta, nuevo inicio de sesión (si la sesión SSO del IdP sigue viva, es una redirección sin contraseña). |
| **Expiración** | Inactividad: 30 min. Absoluta: 12 h. (R; ajustables.) |
| **Revocación** | Borrar la sesión en el servidor la invalida en la petición siguiente (la cookie es opaca). |
| **Desactivación de cuenta** | `UserAccount.active = false` + borrado de todas sus sesiones: efecto **inmediato**. En el IdP también se bloquea (cuando el plan lo permita) para impedir nuevos inicios de sesión. |
| **Sesiones simultáneas** | Permitidas (varios dispositivos). Índice de sesiones por cuenta para revocarlas todas. Límite opcional (p. ej. 5) eliminando la más antigua. |
| **Primer administrador** | El mismo script de cuentas crea la primera cuenta `admin` con su (`issuer`, `subject`). No hay endpoint HTTP para ello. |
| **Recuperación administrativa** | Alcance académico: el script de cuentas reactiva o promueve una cuenta a `admin` (auditado con `actorId = system`). Mejora futura: opción explícita de recuperación que exige acceso al servidor y a la configuración: reactiva o crea un `admin`. Deja evento de auditoría y aviso en el registro. Procedimiento documentado (§8). |

### Almacén de sesiones y la regla de una sola instancia

- **Solo para el piloto** (R, decisión D-4): **en memoria del proceso** (un `Map`). Es correcto porque hay una sola instancia; la consecuencia es que **un reinicio o despliegue cierra todas las sesiones** (los usuarios vuelven a iniciar sesión, normalmente sin contraseña gracias a la sesión SSO del IdP). Controles obligatorios:
  - caducidad por inactividad (30 min) y caducidad absoluta (TTL de 12 h);
  - límite por cuenta (5 sesiones; al superarlo se elimina la más antigua) y límite global (p. ej. 10 000 sesiones; al alcanzarlo se rechazan inicios de sesión nuevos con 503, para que el almacén no crezca sin control);
  - limpieza periódica de sesiones caducadas (temporizador `unref`, cada minuto) además de la comprobación en cada petición;
  - las transacciones de inicio de sesión pendientes (`state`, `nonce`, `code_verifier`) con TTL de 10 min y el mismo límite global.
- No se añade almacenamiento distribuido de sesiones. Evolución (mejora futura): almacén persistente si los reinicios frecuentes molestan. Requiere decidir dónde (nodo `Session` en Neo4j vía v0.4, o un almacén externo); no se adopta todavía.
- Nunca dos instancias: un almacén en memoria con dos instancias rompería las sesiones, igual que la cola de escritura rompería la serialización (ver `production-readiness-v1.md`).

## 5. Identidad de la petición (`req.auth`)

Middleware `authenticate` (montado en `/api`, salvo `GET /api/health`):

1. Lee la cookie de sesión; sin cookie o sesión caducada → 401.
2. Carga la `UserAccount` (caché en memoria de ≤ 30 s, invalidada al cambiar la cuenta desde la administración, que ocurre en el mismo proceso).
3. Cuenta inexistente o `disabled` → borra la sesión y 401.
4. Fija `req.auth = { accountId, role, permissions, sessionId, technicianId? }` y renueva la caducidad deslizante.

Clientes no navegador (scripts, integraciones): fuera del alcance de V1. Si se necesitan, tokens de acceso del IdP (`client_credentials`) validados por JWKS con `jose` en el mismo middleware, con un rol de servicio explícito. No se crean ahora.

## 6. Cookies

| Atributo | Producción | Desarrollo local (`http://localhost`) |
|---|---|---|
| Nombre | `__Host-mapati_session` (exige `Secure`, `Path=/`, sin `Domain`) | `mapati_session` |
| `HttpOnly` | Sí | Sí |
| `Secure` | Sí | No (HTTP local) |
| `SameSite` | `Lax` | `Lax` |
| Contenido | Identificador aleatorio de 256 bits; nada más | Ídem |
| Caducidad | Sesión del servidor (cookie sin `Max-Age` o igual a la absoluta) | Ídem |

## 7. CSRF y CORS

- **Mismo origen recomendado** (R, decisión D-5): servir frontend y API bajo el mismo origen mediante proxy inverso (`/` → estáticos, `/api` y `/auth` → backend). En desarrollo, el proxy del servidor de Vite hace lo mismo. Así CORS deja de ser necesario para la aplicación y la cookie es de primer nivel.
- Si se mantienen orígenes distintos (p. ej. `app.` y `api.` del mismo dominio): CORS con `credentials: true` y **un** origen exacto; el cliente usa `credentials: 'include'`. Dos subdominios del mismo dominio son el mismo *site*, así que `SameSite=Lax` sigue funcionando.
- Defensas CSRF (las tres): `SameSite=Lax`; en todo método que no sea `GET`/`HEAD`, comprobar que `Origin` (o, en su defecto, `Referer`) coincide con el origen permitido, si no 403; ningún `GET` modifica estado (ya es así en la API, H).
- `POST /auth/logout` también lleva la comprobación de origen.

## 8. Recuperación administrativa (procedimiento)

*Mejora futura.* En el alcance académico basta el script de cuentas (tabla de flujos). Procedimiento de referencia para producción:

1. Quien opera el servidor ejecuta el script de recuperación con la configuración de producción (requiere acceso al servidor y a los secretos: es la frontera de confianza).
2. El script crea o reactiva una cuenta `admin` para un email indicado, la deja `invited` si no tiene sujeto del IdP, y registra un evento de auditoría `admin.recovery`.
3. La persona inicia sesión en el IdP (con recuperación de contraseña del IdP si hace falta) y queda vinculada.
4. Revisar después las cuentas `admin` y las sesiones.

Si se pierde el acceso a la consola del IdP: recuperación según el proveedor; por eso, al menos dos personas con acceso administrativo a la consola del IdP y MFA en ellas (R).

## 9. Frontend

- Al cargar: `GET /api/me` → `{ accountId, displayName, role, permissions }` o 401. Con 401, pantalla de «Iniciar sesión» (botón que navega a `/auth/login?returnTo=<ruta actual>`), sin formulario propio de contraseña.
- **Rutas protegidas**: un *loader* o componente de ruta exige sesión; la navegación lateral y las acciones se muestran según `permissions`. Es comodidad, no seguridad.
- **401 en cualquier petición** (sesión caducada o revocada): se limpia la caché de TanStack Query (`queryClient.clear()`), se muestra «La sesión ha caducado» con opción de volver a entrar conservando la ruta. Si había cambios sin guardar, se avisa antes de redirigir.
- **403**: mensaje «No tiene permiso para realizar esta operación», sin reintento.
- **Escrituras ambiguas** (diseño actual): sin cambios; una 401 tras una escritura ambigua sigue siendo «resultado desconocido».
- **Cierre de sesión**: `POST /auth/logout`, `queryClient.clear()`, navegación a la URL de cierre del IdP.
- **Cambio de usuario**: la caché siempre se vacía al cerrar sesión y al detectar un `accountId` distinto en `/api/me`.
- **Accesibilidad**: los formularios de credenciales son del IdP (revisar su accesibilidad al elegirlo); la pantalla de MapaTI es un botón con texto claro y mensajes en regiones `role="alert"`.
- **CSP** del servidor estático (ver `production-readiness-v1.md`).

## 10. Desarrollo local y producción

| | Desarrollo | Producción |
|---|---|---|
| IdP | Tenant/aplicación de desarrollo separada | Tenant/aplicación de producción |
| Origen | `http://localhost:5173` con proxy de Vite a `http://localhost:3000` para `/api` y `/auth` | `https://<dominio>` con proxy inverso |
| URL de retorno registrada | `http://localhost:5173/auth/callback` | `https://<dominio>/auth/callback` |
| Cookie | `mapati_session`, sin `Secure` | `__Host-mapati_session`, `Secure` |
| Secretos | `backend/.env` local (`OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `SESSION_*`) | Gestor de secretos del alojamiento |
| Modo | `AUTH_MODE=required`; `disabled` solo permitido si `NODE_ENV !== 'production'` y solo para pruebas | `AUTH_MODE=required` obligatorio; el arranque falla si no |
| Pruebas automáticas | IdP simulado (emisor OIDC de prueba en memoria o funciones inyectadas); nunca el IdP real | — |

## 11. Implementación V1 (Authentication Foundation)

Implementado en la fase 1 (contrato completo en `docs/arquitectura/api-autenticacion.md`; configuración de Auth0 en `auth0-setup-v1.md`; modelo en `docs/modelo-datos/modelo-grafo-v0.4.md`). Lo que no figura aquí sigue como en el diseño.

| Aspecto | Diseño (§§ anteriores) | Implementación V1 | Motivo |
|---|---|---|---|
| Variables | `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `SESSION_*`, `AUTH_MODE` (§10) | `AUTH0_ISSUER`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET`, `AUTH0_CALLBACK_URL`; `FRONTEND_ORIGIN` hace de `APP_ORIGIN`. Sin `AUTH_MODE` ni `SESSION_*` | Especificación de la fase 1. Sin modo «desactivado»: en desarrollo, sin variables, la API sigue protegida y el login informa `not_configured`; en producción no arranca. Los parámetros de sesión son constantes del código. |
| Contexto de la petición | `req.auth = { accountId, role, permissions, sessionId, … }` (§5) | `req.user = { id, displayName, role }` y `req.requestId` | Los permisos no se guardan en la petición: `authorize(permiso)` los consulta en `policy.js` a partir del rol. El id de sesión no se expone a los manejadores. |
| Consulta de la cuenta | Caché ≤ 30 s (§5) | Consulta a Neo4j (`executeRead`) en **cada** petición protegida, sin caché | Más simple y más estricto: una cuenta desactivada pierde el acceso en la petición siguiente. |
| `GET /api/me` | `{ accountId, displayName, role, permissions }` (§9) | `{ id, displayName, role, permissions }` | `permissions` desde RBAC V1, derivados del rol de la `UserAccount`. |
| Cookies | `__Host-mapati_session` en producción (§6) | `mapati_session` / `mapati_login` en desarrollo; `__Host-mapati_session` / `__Host-mapati_login` en producción | Como el diseño; también la cookie de transacción. |
| CSRF | `Origin` o, en su defecto, `Referer` (§7) | Solo `Origin`, exacto; sin `Origin` → 403 | Comprobación estricta pedida por la fase 1; los navegadores actuales envían `Origin` en `POST`, `PATCH`, `PUT` y `DELETE`. |
| Desactivación | Borrar todas las sesiones de la cuenta (§4) | La sesión se invalida en la siguiente petición (el middleware comprueba `active`) | No hay operación de desactivación en la fase 1; el efecto es igualmente inmediato a efectos de acceso. |
| 401 en el frontend | `queryClient.clear()` y aviso «La sesión ha caducado» (§9) | La sesión se marca como cerrada, `RequireAuth` redirige a `/login?returnTo=…` y la pantalla de acceso elimina de la caché los datos protegidos. Además (RBAC V1), si cambia el usuario de la sesión se eliminan los datos del anterior, y un 403 vuelve a pedir `GET /api/me` | Mismo efecto (sin datos anteriores visibles, sin bucles); sin aviso específico de caducidad. |
| Actividad de la sesión | Caducidad deslizante (§4) | Igual, salvo `GET /api/health/neo4j`, que exige sesión pero no renueva la inactividad | La barra superior lo consulta cada 30 s: si contara como actividad, una pestaña abierta sin uso nunca caducaría. |
| `displayName` | Claim `name` (propuesta v0.4) | `name`, o `nickname` si `name` es un email; nunca un valor con forma de email | Auth0 usa el email como `name` de los usuarios de base de datos sin nombre; el modelo no almacena email. |
| Script de cuentas | Alta, cambio de rol o estado, vínculo con técnico | Solo alta (`users:create`), con simulación sin `--apply` y negativa a escribir si el backend está en marcha; auditada (`user.created`, actor `system`) | RBAC V1 no añade cambios de rol ni de estado (no se pidieron); cualquier operación futura de ese tipo debe proteger al último `admin` en la misma transacción. `REPRESENTS` no se implementa todavía. |
| Health | `GET /api/health/neo4j` autenticado en la fase 2 (D-11) | Autenticado desde la fase 1 y con `system:health` (admin, operator) desde la fase 2; `GET /api/health` sin `uptimeSeconds` | Especificación de las fases 1 y 2. El frontend no lo consulta para `viewer`. |
| Cliente OIDC | `openid-client` (D-3) | `openid-client` 6.9.1 (ESM, Node ≥ 24), descubrimiento, PKCE S256, `state`, `nonce`, verificación de firma del ID token por JWKS (`enableNonRepudiationChecks`), `client_secret_post` | — |
