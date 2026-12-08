# ADR-001: Arquitectura de seguridad V1

- **Estado:** Decisiones 1–9 confirmadas para el **alcance académico** (`README.md`). Implementadas en el código Authentication Foundation V1, RBAC V1 y Audit Trail V1 (estado por decisión en `README.md`, «Decisiones»); pendientes la prueba con Auth0 real y la migración en AuraDB.
- **Fecha:** 2026-12-07 (revisada el mismo día: evaluación de proveedores y alcance académico)
- **Contexto de código:** `develop` `522db56`.

## Contexto

MapaTI no tiene identidad, autorización ni auditoría (hecho verificado: `backend/src/app.js` monta los 33 endpoints sin ningún middleware de identidad). Se necesita una arquitectura que permita implementarlas por fases sin rehacer el sistema, con costes controlados, sin criptografía propia y respetando dos restricciones existentes: **una sola instancia del backend** y **cola global de escritura** (`runWrite`).

## Decisiones

| # | Decisión | Alternativas consideradas | Motivo |
|---|---|---|---|
| 1 | **Las cuentas de usuario (`UserAccount`) son una entidad distinta de `Technician`**, con vínculo opcional `REPRESENTS` (0..1 ↔ 0..1). | Añadir credenciales o rol a `Technician`. | Ciclos de vida distintos; una persona puede ser una cosa, otra, ambas o ninguna. |
| 2 | **Autenticación delegada a un IdP OIDC**; MapaTI nunca ve contraseñas. **Auth0 Free para la demostración académica** (D-1), sin MFA ni passkeys obligatorias; no se afirma que Free incluya Pro MFA. Para producción: exigir passkey o factor fuerte a administradores (Auth0 Essentials o Supabase Pro), tras un *spike* aislado. | Supabase Auth (OAuth 2.1 Server), Clerk, ZITADEL, Keycloak autoalojado, contraseñas propias. | OIDC estándar, pantallas de inicio de sesión alojadas por el proveedor, sin pausa documentada en Free, passkeys incluidas; pero una conexión con passkeys mantiene las contraseñas, así que «solo passkey» no se puede imponer en el IdP (`auth-architecture-v1.md`, §3.1). Supabase: OIDC con clientes confidenciales vía OAuth 2.1 Server (beta), pero exige construir las pantallas de inicio de sesión y consentimiento con sesión en el navegador (§3.2). Clerk: MFA de pago y modelo propietario. Keycloak: carga operativa. |
| 3 | **Patrón BFF**: el backend es el cliente OIDC confidencial (Authorization Code + PKCE) con `openid-client`; el navegador solo recibe una **cookie de sesión opaca** `HttpOnly`, `Secure`, `SameSite=Lax`. | Tokens en la SPA (memoria o `localStorage`) + Bearer. | Ningún token accesible a JavaScript; sin almacenamiento persistente de tokens en el navegador; revocación inmediata. |
| 4 | **Sesiones en memoria del proceso, solo para el piloto**, con caducidad por inactividad, TTL absoluto, límites por cuenta y global, y limpieza periódica. | Almacén persistente (Neo4j v0.4, externo). | Correcto con una instancia; coste aceptado: los reinicios cierran sesiones. Antes de producción estable, reevaluar. |
| 5 | **Mismo origen** frontend/API mediante proxy inverso (y proxy de Vite en desarrollo). | Orígenes distintos con CORS y credenciales. | Elimina CORS de la aplicación y simplifica cookies y CSRF. |
| 6 | **Roles y permisos en MapaTI** (`admin`, `operator`, `viewer`), aplicados por un middleware `authorize(permiso)` con una tabla central y **denegación por defecto**. `viewer` sin `email` de técnicos; eliminación de incidentes solo `admin`. | Roles en claims del IdP (p. ej. roles de Auth0); comprobaciones dispersas. | El rol es autoritativo en un solo sitio, cambia con efecto inmediato y no depende del plan ni de los roles del IdP. |
| 7 | **Auditoría como nodos `AuditEvent` aislados en Neo4j, en la misma transacción que el cambio** (fallo cerrado para las escrituras del dominio), append-only **por política de la aplicación**, más copia en registros estructurados. Exportación futura a almacenamiento externo append-only. | BD relacional, plataforma externa, solo registros. | Única opción atómica con el cambio y compatible con la cola, sin infraestructura nueva. **No** protege frente a quien controle Neo4j o sus credenciales (`audit-trail-architecture-v1.md`, §4.1). |
| 8 | **Nuevas etiquetas solo mediante un modelo v0.4 aprobado** (especificación mínima en `propuesta-modelo-v0.4.md`: `UserAccount` identificada por (`issuer`, `subject`), `AuditEvent` con referencias escalares, `REPRESENTS` opcional). v0.3 no cambia. | Añadir etiquetas sin versión de modelo. | Regla del proyecto. |
| 9 | **Despliegue con una sola instancia y estrategia *recreate***. | *Rolling* / *blue-green*. | Evita dos instancias simultáneas (cola y sesiones). |

## Consecuencias

- Positivas: ninguna contraseña ni token del IdP en MapaTI ni en el navegador; revocación y cambios de rol inmediatos; auditoría consistente con las escrituras; salida del IdP posible sin reescribir el backend.
- Negativas: los reinicios cierran sesiones; dependencia de un SaaS de identidad; cada escritura añade un `AuditEvent`, cuya integridad depende de proteger las credenciales de Neo4j; nuevas dependencias (`openid-client`, `express-rate-limit`), a añadir en su fase.
- Alcance: la implementación académica cubre autenticación, roles, autorización, sesiones y auditoría en Neo4j; MFA, administración avanzada de usuarios, auditoría externa, alta disponibilidad y configuración de producción quedan como mejoras futuras.
- Contrato de la API (cambios futuros, ninguno en esta fase): aparecen 401, 403 y 429; `email` de técnicos oculto a `viewer` (D-6); health de Neo4j autenticado (D-11). Se documentarán en cada API al implementarse.

## Decisiones abiertas

Lista D-1…D-12 en `README.md` de esta carpeta.
