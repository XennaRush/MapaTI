# Seguridad de MapaTI

**Estado: diseño (Security Architecture V1).** Autenticación, autorización y auditoría **no están implementadas**. Hoy cualquier cliente con acceso de red al backend puede leer y modificar todos los datos: MapaTI solo debe ejecutarse en entornos locales de confianza hasta completar al menos las fases 0–2 del plan.

Auditoría realizada sobre `develop` `522db56` (2026-12-07), sin conectar a AuraDB ni instalar dependencias. Cada documento separa **hechos verificados**, **inferencias** y **recomendaciones**.

## Documentos

| Documento | Contenido |
|---|---|
| `threat-model-v1.md` | Sistema auditado, activos, clasificación de la información (S1–S5), riesgos confirmados en el código (C-1…C-9), STRIDE y 24 escenarios con mitigación y prioridad. |
| `permissions-matrix-v1.md` | Inventario de los 33 endpoints (tipo, recurso, riesgo, sensibilidad), roles, matriz endpoint × rol, autorización centralizada con denegación por defecto y administración de usuarios. |
| `auth-architecture-v1.md` | Separación `Technician` / cuenta de usuario, comparativa de proveedores (Supabase Auth, Clerk, Auth0, Keycloak, ZITADEL), passkeys en Auth0 y administradores (§3.1), Supabase OAuth 2.1 Server frente al BFF (§3.2), arquitectura BFF con OIDC y cookie `HttpOnly`, flujos, CSRF, frontend, desarrollo y producción. |
| `audit-trail-architecture-v1.md` | Eventos, estructura, alternativas de persistencia, recomendación (Neo4j en la misma transacción), datos que nunca se registran, política ante fallos y retención. |
| `production-readiness-v1.md` | Backend (entorno, CORS, cabeceras, limitación, tiempos, registros, health), AuraDB, frontend (CSP), despliegue de una instancia y lista de comprobación. |
| `adr-001-arquitectura-seguridad-v1.md` | Registro de las decisiones arquitectónicas principales. |
| `propuesta-modelo-v0.4.md` | Propuesta (no aprobada) de `UserAccount`, `AuditEvent` y `REPRESENTS`. El modelo oficial sigue siendo v0.3. |

## Resumen de la arquitectura propuesta

```mermaid
flowchart TB
  subgraph Navegador
    SPA[React SPA<br/>sin tokens, cookie HttpOnly]
  end
  subgraph Backend[Backend Express · una instancia]
    A[authenticate<br/>sesión → UserAccount] --> Z[authorize permiso<br/>tabla central, denegación por defecto]
    Z --> S[Servicios actuales]
    S --> W[runWrite + cola global<br/>+ AuditEvent en la misma transacción]
  end
  SPA -- "/api, /auth (mismo origen)" --> A
  Backend -- OIDC Authorization Code + PKCE --> IdP[IdP OIDC<br/>provisional: Auth0, D-1 pendiente]
  W --> N[(Neo4j AuraDB<br/>v0.3 + v0.4 propuesto)]
```

## Decisiones

Estado de cada punto tras la revisión del 2026-12-07. «Confirmada» significa recomendación aceptada para el diseño; **ninguna está implementada**.

| ID | Decisión | Estado | Recomendación |
|---|---|---|---|
| D-1 | Proveedor de identidad | **Pendiente** del *spike* | Provisional: Auth0 Free, solo vía OIDC, **condicionado** a poder exigir passkey a los administradores sin alternativa menos segura (`auth-architecture-v1.md`, §3.1: en el IdP no es posible; solo un control compensatorio por verificar). Si no se cumple, evaluar Auth0 Essentials o Supabase Pro (OAuth 2.1 Server, §3.2) antes de elegir. Salida: Keycloak. |
| D-2 | Modelo v0.4 (`UserAccount`, `AuditEvent`, `REPRESENTS`) | Propuesta conservada, pendiente de especificación definitiva | `propuesta-modelo-v0.4.md`. No se crea `modelo-grafo-v0.4.md` todavía. |
| D-3 | Cliente OIDC del backend | Confirmada | `openid-client`. |
| D-4 | Sesiones | Confirmada **solo para el piloto** | En memoria, con caducidad por inactividad (30 min), TTL absoluto (12 h), límite por cuenta y global, y limpieza periódica (`auth-architecture-v1.md`, §4). Se cierran al reiniciar. |
| D-5 | Topología | Confirmada | Mismo origen mediante proxy inverso (y proxy de Vite en desarrollo); `VITE_API_BASE_URL` pasará a ruta relativa. |
| D-6 | Privacidad de técnicos | Confirmada | `viewer` sin `email`; `name` (dato personal de uso operativo) y `specialty` (reclasificada como interna, S2) visibles para usuarios autenticados. El contrato actual no cambia hasta la fase 2. |
| D-7 | Eliminación de incidentes `open` | Confirmada | Exclusiva de `admin`, auditada con copia de los campos no sensibles. |
| D-8 | Auditoría | Confirmada | Fallo cerrado para las escrituras del dominio y de cuentas, evento en la misma transacción. Append-only solo por política de la aplicación; no resiste a quien controle Neo4j (`audit-trail-architecture-v1.md`, §4.1). |
| D-9 | Retención | Confirmada como **provisional** | Eventos 1 año, registros 30 días, IP truncada en los eventos; sujeto a la política de la organización. |
| D-10 | Limitación de frecuencia | Confirmada | `express-rate-limit` con almacén en memoria (una instancia). |
| D-11 | Health checks | Confirmada | `GET /api/health`: liveness pública mínima. `GET /api/health/neo4j`: autenticado (`system:health`). Cambio de contrato en la fase 2. |
| D-12 | Nivel de AuraDB de producción | **Aplazada** | Hasta definir el entorno de producción y su presupuesto. |

Discrepancia detectada: la especificación de esta fase menciona Zustand como gestor de estado, pero el frontend no lo usa (H: `frontend/package.json` solo tiene `@tanstack/react-query`, `cytoscape`, `react`, `react-dom`, `react-router`). El diseño no lo necesita: la identidad viene de `GET /api/me` a través de TanStack Query.

## Plan de implementación

Reorganizado respecto a la propuesta inicial: se añade una **fase 0** de endurecimiento sin dependencias, la **auditoría pasa antes de la administración de usuarios** (la administración debe auditarse desde el primer día) y RBAC se implementa en el backend junto con la autenticación, antes de la interfaz.

| Fase | Alcance | Dependencias | Archivos afectados (previstos) | Cambios arquitectónicos | Riesgos | Pruebas de aceptación | Criterio de finalización |
|---|---|---|---|---|---|---|---|
| **0. Endurecimiento** | `requestId`, registros estructurados con redacción, `trust proxy` configurable, tiempos HTTP explícitos, validación de entorno de producción, limitación de frecuencia con `express-rate-limit` (D-10), `timeout` en lecturas. | Aprobación de la dependencia `express-rate-limit` | `app.js`, `server.js`, `config/env.js`, `middleware/` (nuevos: `request-id.js`, `rate-limit.js`, `logging.js`), `error-handler.js`, docs de cada API (429, `requestId`) | Ninguno en el dominio | Contrato nuevo (429); limitar demasiado | 429 al superar el límite y `Retry-After`; registros sin consulta ni secretos; arranque en producción falla con configuración insegura | Suites verdes; documentación de 429; revisión de registros |
| **1. Identidad (backend)** | *Spike* de selección del IdP cerrado (D-1), especificación y migración de v0.4 (`UserAccount`), OIDC BFF (`/auth/login`, `/auth/callback`, `/auth/logout`, `GET /api/me`), sesiones en memoria, `authenticate` en todo `/api` salvo health, invitaciones mínimas, script del primer administrador, `AUTH_MODE`. | D-1 (tras el *spike*), D-2, D-3, D-4, D-5 | `config/env.js`, `security/` (nuevo: `oidc.js`, `sessions.js`, `authenticate.js`), `routes/auth.routes.js`, `repositories/user-account.repository.js`, `scripts/bootstrap-admin.js`, `init-neo4j.js`, `docs/modelo-datos/modelo-grafo-v0.4.md` | Nueva frontera de confianza; contrato 401 | Romper el frontend actual: mitigado con `AUTH_MODE` solo en desarrollo; errores de configuración OIDC | IdP simulado: login correcto, `state`/`nonce` inválidos, cuenta inexistente/desactivada → 401, caducidad, logout, CSRF por `Origin`; ninguna ruta de `/api` accesible sin sesión (prueba que recorre el router) | Todas las rutas protegidas; prueba manual con el IdP de desarrollo |
| **2. Autorización (backend)** | Tabla de permisos, `authorize()`, denegación por defecto, ocultación de `email` (D-6), health autenticado (D-11). | Fase 1 | `security/policy.js`, `security/authorize.js`, todos los `routes/*.js`, serialización de técnicos, `health.routes.js`, docs de API | Permisos declarados en el registro de cada ruta | Olvidar una ruta (mitigado por la prueba de cobertura) | Matriz completa: cada endpoint × cada rol → código esperado; prueba de cobertura de rutas; 403 antes de leer el recurso | Matriz verde al 100 % |
| **3. Interfaz de autenticación** | Pantalla de acceso, `/api/me`, rutas protegidas, navegación por permisos, 401/403, cierre de sesión, limpieza de caché, proxy de Vite. | Fases 1–2 | `services/api/client.js` (401/403), `app/routes.jsx`, `app/AppLayout`, nuevo `features/auth/`, `vite.config.js`, `.env.example` | Mismo origen en desarrollo | Escrituras ambiguas al caducar la sesión (mantener semántica actual) | Pruebas: sin sesión → acceso; 401 durante el uso → aviso y caché vacía; acciones ocultas sin permiso; StrictMode | Flujo completo en navegador con IdP de desarrollo |
| **4. Auditoría** | `AuditEvent` (v0.4), `runWrite` con evento en la misma transacción, eventos de sesión y de denegación, `GET /api/admin/audit`. | Fases 1–2, D-8, D-9 | `infrastructure/run-write.js`, servicios (parámetro `actor`), `repositories/audit.repository.js`, `routes/admin-audit.routes.js` | Toda escritura pasa a llevar actor | Rendimiento de la cola; datos sensibles en `changes` | Cada operación de la tabla de §2 crea exactamente un evento; transacción revertida ⇒ sin evento; ningún evento contiene email, descripción ni secretos | Cobertura de eventos al 100 % |
| **5. Administración de usuarios** | Interfaz y API: listar, invitar, cambiar rol, desactivar/reactivar, revocar sesiones, vincular técnico; protección del último administrador. | Fases 1–4 | `routes/admin-users.routes.js`, servicio y repositorio de cuentas, nuevo `features/admin/` | — | Bloqueo administrativo | Último admin: 409 también con peticiones concurrentes; desactivación ⇒ 401 inmediato; cada acción auditada | Pruebas verdes; recuperación administrativa ensayada |
| **6. Producción** | Despliegue de una instancia (*recreate*), HTTPS, dominio, CSP, secretos, monitorización, copias y restauración probada, `npm audit` en CI, revisión de seguridad final. | Fases 0–5, D-12 (aplazada), elección de alojamiento y presupuesto | Configuración del alojamiento (fuera del código), `docs/` | — | Configuración incorrecta | Lista de `production-readiness-v1.md`, §5, completa; restauración probada | Lista completa y aprobada |
