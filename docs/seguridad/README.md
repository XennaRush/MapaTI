# Seguridad de MapaTI

**Estado: diseño (Security Architecture V1).** Autenticación, autorización y auditoría **no están implementadas**. Hoy cualquier cliente con acceso de red al backend puede leer y modificar todos los datos: MapaTI solo debe ejecutarse en entornos locales de confianza hasta completar al menos las fases 0–2 del plan.

Auditoría realizada sobre `develop` `522db56` (2026-12-07), sin conectar a AuraDB ni instalar dependencias. Cada documento separa **hechos verificados**, **inferencias** y **recomendaciones**.

## Documentos

| Documento | Contenido |
|---|---|
| `threat-model-v1.md` | Sistema auditado, activos, clasificación de la información (S1–S5), riesgos confirmados en el código (C-1…C-9), STRIDE y 24 escenarios con mitigación y prioridad. |
| `permissions-matrix-v1.md` | Inventario de los 33 endpoints (tipo, recurso, riesgo, sensibilidad), roles, matriz endpoint × rol, autorización centralizada con denegación por defecto y administración de usuarios. |
| `auth-architecture-v1.md` | Separación `Technician` / cuenta de usuario, comparativa de proveedores (Supabase Auth, Clerk, Auth0, Keycloak, ZITADEL), arquitectura BFF con OIDC y cookie `HttpOnly`, flujos, CSRF, frontend, desarrollo y producción. |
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
  Backend -- OIDC Authorization Code + PKCE --> IdP[IdP OIDC<br/>piloto: Auth0]
  W --> N[(Neo4j AuraDB<br/>v0.3 + v0.4 propuesto)]
```

## Decisiones que requieren aprobación

| ID | Decisión | Recomendación |
|---|---|---|
| D-1 | Proveedor de identidad | Auth0 Free para el piloto, solo vía OIDC; alternativa Supabase Auth Pro; salida Keycloak. |
| D-2 | Modelo v0.4 (`UserAccount`, `AuditEvent`, `REPRESENTS`) | Aprobar para redactar `modelo-grafo-v0.4.md` en la fase 1. |
| D-3 | Dependencia `openid-client` en el backend | Aprobar (única dependencia de autenticación). |
| D-4 | Sesiones en memoria (se cierran al reiniciar) | Aceptar para el piloto. |
| D-5 | Mismo origen mediante proxy inverso (y proxy de Vite en desarrollo); `VITE_API_BASE_URL` pasaría a ruta relativa | Aprobar. |
| D-6 | Ocultar `email` de técnicos al rol `viewer` (cambio de contrato) | Aprobar. |
| D-7 | `operator` puede eliminar incidentes `open` | Sí, con auditoría que conserve los campos no sensibles; alternativa: solo `admin`. |
| D-8 | Auditoría en Neo4j en la misma transacción, fallo cerrado | Aprobar. |
| D-9 | Retención: eventos 1 año, registros 30 días, IP truncada en eventos | Aprobar o ajustar a requisitos legales de la organización. |
| D-10 | Limitación de frecuencia: `express-rate-limit` o implementación mínima propia en memoria | Implementación mínima propia (una instancia; evita dependencia) salvo que se prefiera la biblioteca. |
| D-11 | `GET /api/health/neo4j` autenticado (cambio de contrato; la barra superior se adapta) | Aprobar. |
| D-12 | Nivel de AuraDB de producción (copias, IP, usuarios restringidos) | Confirmar el nivel actual y elegir producción (Professional mínimo por copias diarias; Business Critical si se exige filtrado de IP o usuarios de mínimo privilegio). |

Discrepancia detectada: la especificación de esta fase menciona Zustand como gestor de estado, pero el frontend no lo usa (H: `frontend/package.json` solo tiene `@tanstack/react-query`, `cytoscape`, `react`, `react-dom`, `react-router`). El diseño no lo necesita: la identidad viene de `GET /api/me` a través de TanStack Query.

## Plan de implementación

Reorganizado respecto a la propuesta inicial: se añade una **fase 0** de endurecimiento sin dependencias, la **auditoría pasa antes de la administración de usuarios** (la administración debe auditarse desde el primer día) y RBAC se implementa en el backend junto con la autenticación, antes de la interfaz.

| Fase | Alcance | Dependencias | Archivos afectados (previstos) | Cambios arquitectónicos | Riesgos | Pruebas de aceptación | Criterio de finalización |
|---|---|---|---|---|---|---|---|
| **0. Endurecimiento** | `requestId`, registros estructurados con redacción, `trust proxy` configurable, tiempos HTTP explícitos, validación de entorno de producción, limitación de frecuencia (D-10), `timeout` en lecturas. | Ninguna (D-10 si se usa biblioteca) | `app.js`, `server.js`, `config/env.js`, `middleware/` (nuevos: `request-id.js`, `rate-limit.js`, `logging.js`), `error-handler.js`, docs de cada API (429, `requestId`) | Ninguno en el dominio | Contrato nuevo (429); limitar demasiado | 429 al superar el límite y `Retry-After`; registros sin consulta ni secretos; arranque en producción falla con configuración insegura | Suites verdes; documentación de 429; revisión de registros |
| **1. Identidad (backend)** | Aprobación de v0.4 y migración (`UserAccount`), OIDC BFF (`/auth/login`, `/auth/callback`, `/auth/logout`, `GET /api/me`), sesiones en memoria, `authenticate` en todo `/api` salvo health, invitaciones mínimas, script del primer administrador, `AUTH_MODE`. | D-1, D-2, D-3, D-4, D-5; *spike* del IdP | `config/env.js`, `security/` (nuevo: `oidc.js`, `sessions.js`, `authenticate.js`), `routes/auth.routes.js`, `repositories/user-account.repository.js`, `scripts/bootstrap-admin.js`, `init-neo4j.js`, `docs/modelo-datos/modelo-grafo-v0.4.md` | Nueva frontera de confianza; contrato 401 | Romper el frontend actual: mitigado con `AUTH_MODE` solo en desarrollo; errores de configuración OIDC | IdP simulado: login correcto, `state`/`nonce` inválidos, cuenta inexistente/desactivada → 401, caducidad, logout, CSRF por `Origin`; ninguna ruta de `/api` accesible sin sesión (prueba que recorre el router) | Todas las rutas protegidas; prueba manual con el IdP de desarrollo |
| **2. Autorización (backend)** | Tabla de permisos, `authorize()`, denegación por defecto, ocultación de `email` (D-6), health autenticado (D-11). | Fase 1 | `security/policy.js`, `security/authorize.js`, todos los `routes/*.js`, serialización de técnicos, `health.routes.js`, docs de API | Permisos declarados en el registro de cada ruta | Olvidar una ruta (mitigado por la prueba de cobertura) | Matriz completa: cada endpoint × cada rol → código esperado; prueba de cobertura de rutas; 403 antes de leer el recurso | Matriz verde al 100 % |
| **3. Interfaz de autenticación** | Pantalla de acceso, `/api/me`, rutas protegidas, navegación por permisos, 401/403, cierre de sesión, limpieza de caché, proxy de Vite. | Fases 1–2 | `services/api/client.js` (401/403), `app/routes.jsx`, `app/AppLayout`, nuevo `features/auth/`, `vite.config.js`, `.env.example` | Mismo origen en desarrollo | Escrituras ambiguas al caducar la sesión (mantener semántica actual) | Pruebas: sin sesión → acceso; 401 durante el uso → aviso y caché vacía; acciones ocultas sin permiso; StrictMode | Flujo completo en navegador con IdP de desarrollo |
| **4. Auditoría** | `AuditEvent` (v0.4), `runWrite` con evento en la misma transacción, eventos de sesión y de denegación, `GET /api/admin/audit`. | Fases 1–2, D-8, D-9 | `infrastructure/run-write.js`, servicios (parámetro `actor`), `repositories/audit.repository.js`, `routes/admin-audit.routes.js` | Toda escritura pasa a llevar actor | Rendimiento de la cola; datos sensibles en `changes` | Cada operación de la tabla de §2 crea exactamente un evento; transacción revertida ⇒ sin evento; ningún evento contiene email, descripción ni secretos | Cobertura de eventos al 100 % |
| **5. Administración de usuarios** | Interfaz y API: listar, invitar, cambiar rol, desactivar/reactivar, revocar sesiones, vincular técnico; protección del último administrador. | Fases 1–4 | `routes/admin-users.routes.js`, servicio y repositorio de cuentas, nuevo `features/admin/` | — | Bloqueo administrativo | Último admin: 409 también con peticiones concurrentes; desactivación ⇒ 401 inmediato; cada acción auditada | Pruebas verdes; recuperación administrativa ensayada |
| **6. Producción** | Despliegue de una instancia (*recreate*), HTTPS, dominio, CSP, secretos, monitorización, copias y restauración probada, `npm audit` en CI, revisión de seguridad final. | Fases 0–5, D-12, elección de alojamiento | Configuración del alojamiento (fuera del código), `docs/` | — | Configuración incorrecta | Lista de `production-readiness-v1.md`, §5, completa; restauración probada | Lista completa y aprobada |
