# Arquitectura de autenticación V1

**Estado: diseño, pendiente de aprobación.** Nada de esto está implementado. Decisiones formales en `adr-001-arquitectura-seguridad-v1.md`.

Convenciones: **H** hecho verificado (código o documentación oficial, con fuente y fecha de consulta 2026-12-07) · **I** inferencia · **R** recomendación · **NV** no verificado (debe confirmarse en el *spike* de la fase 1).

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
| Alta | Un `admin` lo registra (API actual) | Invitación de un `admin` |
| Baja | `active: false` (conserva asignaciones) | `status: disabled` (efecto inmediato en el acceso) |
| Datos | nombre, especialidad, email de contacto | sujeto del IdP, rol, estado, email de inicio de sesión |
| Existe sin la otra | Sí (técnico externo sin acceso) | Sí (gestor que no atiende incidentes) |

Vínculo **opcional** 0..1 ↔ 0..1: `(:UserAccount)-[:REPRESENTS]->(:Technician)` (propuesta v0.4, `propuesta-modelo-v0.4.md`). Usos futuros: «mis incidentes asignados», preseleccionar al técnico. Reglas:

- Desactivar la cuenta **no** desactiva al técnico, ni al revés.
- El email del técnico y el email de la cuenta pueden ser distintos; **no** se vinculan automáticamente por coincidir el email (evita vínculos indebidos). Lo hace un `admin`.
- No se modifica el modelo v0.3 en esta fase.

## 3. Comparativa de proveedores

Fuentes oficiales consultadas el 2026-12-07; las cifras pueden cambiar.

| Criterio | Supabase Auth | Clerk | Auth0 | Keycloak (autoalojado) | ZITADEL |
|---|---|---|---|---|---|
| Plan gratuito | 50 000 MAU; 2 proyectos activos; **proyectos gratuitos se pausan tras 1 semana de inactividad** (H, supabase.com/pricing) | Hobby: 50 000 MRU por app; sin MFA, sin bloqueo de usuarios, sesión fija de 7 días (H, clerk.com/pricing) | 25 000 MAU; **gestión de roles no disponible**; factores MFA «Pro» no disponibles (H, auth0.com/pricing) | Software libre, sin licencia (Apache-2.0, H) | Nube: 100 usuarios activos **diarios** (H, zitadel.com/pricing) |
| Primer plan de pago | Pro desde 25 USD/mes, 100 000 MAU incluidos y después 0,00325 USD/MAU (H) | Pro 25 USD/mes (20 anual), 0,02 USD/MRU de 50 001 a 100 000 (H) | Essentials B2C desde 35 USD/mes (500 MAU); B2B desde 150 USD/mes (H) | Coste de infraestructura: servidor + BD relacional (I) | PRO 100 USD/mes (H) |
| Integración con Express | Verificación local por JWKS (`…/auth/v1/.well-known/jwks.json`) con claves asimétricas ES256/RS256; HS256 «no recomendado» (H, docs/auth/jwts y signing-keys) | `@clerk/express` (`clerkMiddleware`, `getAuth`) o verificación sin red con clave pública; RS256 (H) | `express-oauth2-jwt-bearer` (issuer + audience, JWKS por descubrimiento); Auth0 recomienda `@auth0/auth0-express-api` para proyectos nuevos (H) | OIDC estándar (cualquier biblioteca OIDC certificada) (I) | OIDC estándar, certificado (H, repositorio) |
| Flujo para la web | PKCE soportado; `@supabase/ssr` para cookies **en beta e «inestable»** (H) | SDK propio; cookie `__session` en mismo origen o cabecera `Authorization` (H) | Authorization Code + PKCE; el SDK SPA guarda tokens **en memoria por defecto** (H) | Authorization Code + PKCE (`pkceMethod: 'S256'` por defecto en su adaptador JS, H) | OIDC + PKCE (I) |
| Renovación | Refresh token de un solo uso; reutilización fuera de 10 s termina la sesión (H) | Token de sesión «de vida corta» renovado por el SDK (H; duración exacta NV) | Rotación con detección de reutilización: invalida la familia (H) | «Revoke Refresh Token» configurable (H) | NV |
| MFA | TOTP incluido en todos los planes; SMS de pago (H) | Solo Pro/Business (H) | Free: NV qué factores; «Pro MFA» desde Essentials (H) | OTP y WebAuthn (H) | OTP, U2F, passkeys (H) |
| Invitación | `inviteUserByEmail` (solo servidor) (H) | Invitaciones de organización en complemento B2B gratuito (H) | NV en las páginas consultadas | Acciones requeridas y email de restablecimiento (H) | NV |
| Desactivar cuentas | `ban_duration` (H); si revoca sesiones abiertas: NV | Bloqueo solo Pro/Business (H) | NV | Revocación por fecha; cerrar sesiones **no** revoca access tokens ya emitidos (H) | NV |
| Roles | Hook de claims personalizado (Free/Pro, H) | Roles de organización; personalizados con complemento (H) | No en Free (H) | Roles de realm y de cliente (H) | RBAC (H) |
| Correo | Proveedor integrado: **2 emails/hora** → SMTP propio obligatorio en la práctica (H) | NV | NV | SMTP propio (H) | NV |
| Autoalojamiento | Posible (Docker); servidor `supabase/auth` con licencia MIT (H) | No documentado (NV) | Solo «Private Deployment» en Enterprise (H) | Sí: requiere BD relacional (PostgreSQL, MySQL…), HTTPS obligatorio; ~1250 MB de RAM base por pod según su guía (H) | Sí: PostgreSQL ≥ 14, ~512 MB (H); AGPL-3.0 (H) |
| Dependencia del proveedor | Baja (salida autoalojable MIT) | Alta (SDK y modelo propietarios) | Media-alta (OIDC estándar, pero sin salida autoalojada) | Ninguna | Baja |
| Complejidad operativa | Baja (gestionado) | Baja | Baja | **Alta** (servidor, BD, copias, actualizaciones, HTTPS) | Media (nube) / alta (autoalojado) |
| Compatible con backend de una instancia | Sí (verificación local) | Sí | Sí | Sí, pero añade otro servicio con estado | Sí |

Valoración (I/R):

- **Clerk**: descartado para MapaTI. MFA y bloqueo de usuarios solo de pago, y el modelo es propietario (SDK de UI y sesiones propios); maximiza la dependencia.
- **Keycloak**: la opción más completa y sin coste de licencia, pero añade un servidor con estado, una base relacional y su operación. Para un piloto pequeño es la mayor carga operativa. Queda como **ruta de salida** si el coste o la dependencia de un SaaS dejan de ser aceptables (el diseño OIDC lo permite sin reescribir el backend).
- **ZITADEL nube**: el límite gratuito es diario (100 DAU) y el primer plan cuesta 100 USD/mes; licencia AGPL si se autoaloja. Sin ventaja clara frente a las otras dos gestionadas.
- **Supabase Auth**: mejor relación coste/funciones (MFA TOTP gratis, MIT autoalojable). En contra para este diseño: la pausa de proyectos gratuitos, el límite de 2 emails/hora sin SMTP propio y que su integración web con cookies está en beta. Además, es una API propia (GoTrue): si actúa como proveedor OIDC estándar para clientes confidenciales de terceros es **NV**.
- **Auth0**: OIDC estándar de referencia (Authorization Code + PKCE, clientes confidenciales, rotación con detección de reutilización), sin pausa documentada en Free y suficiente para un piloto (25 000 MAU). En contra: sin roles en Free (no los necesitamos: el rol vive en MapaTI), MFA en Free **NV**, sin autoalojamiento.

**Recomendación (R, decisión D-1):** **Auth0 (plan Free) para el piloto**, integrado **solo mediante OIDC estándar** desde el backend (patrón BFF, §4). Salida prevista: Keycloak autoalojado u otro IdP OIDC, cambiando configuración y migrando cuentas. Alternativa válida si se prefiere menor dependencia y menor coste a escala: Supabase Auth en plan Pro (25 USD/mes) con SMTP propio, condicionada a verificar su soporte OIDC para clientes confidenciales.

Comprobaciones obligatorias del *spike* (entrada de la fase 1): MFA disponible en Auth0 Free para las cuentas `admin`; proveedor de correo (en Auth0 el correo integrado es para pruebas: NV, prever SMTP propio); límites de peticiones del inicio de sesión; política de cuentas inactivas del plan.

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
| **Invitación** | Un `admin` crea la `UserAccount` en estado `invited` con email y rol. El usuario recibe un enlace (fase 1: email del IdP o enviado manualmente; más adelante, API de gestión del IdP) y se registra o inicia sesión en el IdP. En el primer inicio de sesión, si el IdP marca el email como verificado y coincide con una invitación pendiente, se vincula `(iss, sub)` a esa cuenta y pasa a `active`. Registro abierto en el IdP desactivado cuando el plan lo permita; aunque no lo esté, sin invitación no hay cuenta en MapaTI y el acceso se deniega. |
| **Renovación** | La sesión de MapaTI se renueva por actividad (caducidad deslizante). No se guardan refresh tokens del IdP: al alcanzar la caducidad absoluta, nuevo inicio de sesión (si la sesión SSO del IdP sigue viva, es una redirección sin contraseña). |
| **Expiración** | Inactividad: 30 min. Absoluta: 12 h. (R; ajustables.) |
| **Revocación** | Borrar la sesión en el servidor la invalida en la petición siguiente (la cookie es opaca). |
| **Desactivación de cuenta** | `UserAccount.status = disabled` + borrado de todas sus sesiones: efecto **inmediato**. En el IdP también se bloquea (cuando el plan lo permita) para impedir nuevos inicios de sesión. |
| **Sesiones simultáneas** | Permitidas (varios dispositivos). Índice de sesiones por cuenta para revocarlas todas. Límite opcional (p. ej. 5) eliminando la más antigua. |
| **Primer administrador** | Script de línea de comandos (`npm run users:bootstrap-admin`), ejecutado por quien opera el servidor: crea la primera invitación `admin` para un email. Se niega si ya existe un `admin` activo. No hay endpoint HTTP para ello. |
| **Recuperación administrativa** | Mismo script con una opción explícita de recuperación, que exige acceso al servidor y a la configuración: reactiva o crea un `admin`. Deja evento de auditoría y aviso en el registro. Procedimiento documentado (§8). |

### Almacén de sesiones y la regla de una sola instancia

- Fase 1: **en memoria del proceso** (un `Map` con caducidad). Es correcto porque hay una sola instancia; la consecuencia es que **un reinicio o despliegue cierra todas las sesiones** (los usuarios vuelven a iniciar sesión, normalmente sin contraseña gracias a la sesión SSO del IdP). Aceptable para un piloto (R, decisión D-4).
- Evolución: almacén persistente si los reinicios frecuentes molestan. Requiere decidir dónde (nodo `Session` en Neo4j vía v0.4, o un almacén externo); no se adopta todavía.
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
