# ADR-001: Arquitectura de seguridad V1

- **Estado:** Propuesto (pendiente de aprobación). Nada implementado.
- **Fecha:** 2026-12-07
- **Contexto de código:** `develop` `522db56`.

## Contexto

MapaTI no tiene identidad, autorización ni auditoría (hecho verificado: `backend/src/app.js` monta los 33 endpoints sin ningún middleware de identidad). Se necesita una arquitectura que permita implementarlas por fases sin rehacer el sistema, con costes controlados, sin criptografía propia y respetando dos restricciones existentes: **una sola instancia del backend** y **cola global de escritura** (`runWrite`).

## Decisiones

| # | Decisión | Alternativas consideradas | Motivo |
|---|---|---|---|
| 1 | **Las cuentas de usuario (`UserAccount`) son una entidad distinta de `Technician`**, con vínculo opcional `REPRESENTS` (0..1 ↔ 0..1). | Añadir credenciales o rol a `Technician`. | Ciclos de vida distintos; una persona puede ser una cosa, otra, ambas o ninguna. |
| 2 | **Autenticación delegada a un IdP OIDC**; MapaTI nunca ve contraseñas. Piloto: **Auth0 Free** (D-1). | Supabase Auth, Clerk, ZITADEL, Keycloak autoalojado, contraseñas propias. | OIDC estándar y maduro, sin pausa documentada en el plan gratuito, suficiente para el piloto; integración solo por OIDC para poder salir hacia Keycloak u otro IdP. Clerk: MFA de pago y modelo propietario. Keycloak: carga operativa. Supabase: alternativa válida en plan Pro (ver `auth-architecture-v1.md`, §3). |
| 3 | **Patrón BFF**: el backend es el cliente OIDC confidencial (Authorization Code + PKCE) con `openid-client`; el navegador solo recibe una **cookie de sesión opaca** `HttpOnly`, `Secure`, `SameSite=Lax`. | Tokens en la SPA (memoria o `localStorage`) + Bearer. | Ningún token accesible a JavaScript; sin almacenamiento persistente de tokens en el navegador; revocación inmediata. |
| 4 | **Sesiones en memoria del proceso** en la fase 1. | Almacén persistente (Neo4j v0.4, externo). | Correcto con una instancia; coste aceptado: los reinicios cierran sesiones. Reevaluar si molesta. |
| 5 | **Mismo origen** frontend/API mediante proxy inverso (y proxy de Vite en desarrollo). | Orígenes distintos con CORS y credenciales. | Elimina CORS de la aplicación y simplifica cookies y CSRF. |
| 6 | **Roles y permisos en MapaTI** (`admin`, `operator`, `viewer`), aplicados por un middleware `authorize(permiso)` con una tabla central y **denegación por defecto**. | Roles en claims del IdP; comprobaciones dispersas. | El rol es autoritativo en un solo sitio, cambia con efecto inmediato y no depende del plan del IdP. |
| 7 | **Auditoría como nodos `AuditEvent` aislados en Neo4j, en la misma transacción que el cambio** (fallo cerrado para escrituras), más copia en registros estructurados. | BD relacional, plataforma externa, solo registros. | Única opción atómica con el cambio y compatible con la cola, sin infraestructura nueva. |
| 8 | **Nuevas etiquetas solo mediante un modelo v0.4 aprobado** (`propuesta-modelo-v0.4.md`). v0.3 no cambia. | Añadir etiquetas sin versión de modelo. | Regla del proyecto. |
| 9 | **Despliegue con una sola instancia y estrategia *recreate***. | *Rolling* / *blue-green*. | Evita dos instancias simultáneas (cola y sesiones). |

## Consecuencias

- Positivas: ninguna contraseña ni token del IdP en MapaTI ni en el navegador; revocación y cambios de rol inmediatos; auditoría consistente con las escrituras; salida del IdP posible sin reescribir el backend.
- Negativas: los reinicios cierran sesiones; dependencia de un SaaS de identidad (Auth0) en el piloto; cada escritura añade un `AuditEvent`; nuevas dependencias (`openid-client`, quizá limitador de frecuencia), a justificar en su fase.
- Contrato de la API: aparecen 401, 403 y 429; `email` de técnicos oculto a `viewer` (si se aprueba D-6); health de Neo4j autenticado (si se aprueba D-11). Son cambios de contrato que se documentarán en cada API al implementarse.

## Decisiones abiertas

Lista D-1…D-12 en `README.md` de esta carpeta.
