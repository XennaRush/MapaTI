# Seguridad de MapaTI

**Estado: diseño aprobado para la implementación académica (Security Architecture V1); fases 1 (autenticación), 2 (RBAC) y 3 (auditoría) implementadas en el código.** Pendiente: configurar y probar Auth0 real, y ejecutar la migración (`db:init`) y el alta de cuentas en AuraDB.

| Fase | Estado |
|---|---|
| 1. Authentication Foundation | **Implementada** en el código y probada con un proveedor OIDC simulado: OIDC con Auth0 (`openid-client`), sesiones del backend, `UserAccount`, script `users:create`, `GET /api/me`, todo `/api` protegido salvo `GET /api/health`, pantalla de acceso. **Pendiente**: configurar Auth0 (`auth0-setup-v1.md`), probar el inicio de sesión real y migrar/verificar `UserAccount` en AuraDB. |
| 2. RBAC | **Implementada** en el código y probada (backend y frontend): tabla única de permisos (`backend/src/security/policy.js`), `authorize(permiso)` con denegación por defecto en todos los endpoints, prueba que recorre las rutas, `email` oculto a `viewer`, `GET /api/health/neo4j` solo con `system:health`, `GET /api/me` con `permissions`, rutas protegidas y pantalla 403 en el frontend. |
| 3. Audit Trail | **Implementada** en el código y probada con dobles de Neo4j: `AuditEvent` en la misma transacción que cada escritura (fallo cerrado), `authz.denied` para escrituras denegadas (fallo abierto), `GET /api/audit-events` y página `/audit` solo para `admin`. **Pendiente**: crear su restricción e índices en AuraDB (`db:init`). Append-only por política de la aplicación; **no** técnicamente inmutable. |
| 4. Demo Readiness | Guion preparado (`demo-scenarios-v1.md`); su ejecución requiere Auth0 real y la migración en AuraDB. |

La API no es accesible sin sesión y cada endpoint exige su permiso según el rol de la `UserAccount` (leído de Neo4j en cada petición). Rutas, cookies y respuestas: `docs/arquitectura/api-autenticacion.md`; auditoría: `docs/arquitectura/api-audit.md`.

MapaTI es un **proyecto académico** (proyecto final universitario). Lo que se implementará está en «Alcance académico de implementación»; el resto del análisis (amenazas, comparativa de proveedores, plan completo, preparación para producción) se conserva como evidencia del diseño y como referencia para un entorno de producción.

Auditoría realizada sobre `develop` `522db56` (2026-12-07), sin conectar a AuraDB ni instalar dependencias. Cada documento separa **hechos verificados**, **inferencias** y **recomendaciones**.

## Documentos

| Documento | Contenido |
|---|---|
| `threat-model-v1.md` | Sistema auditado, activos, clasificación de la información (S1–S5), riesgos confirmados en el código (C-1…C-9), STRIDE y 24 escenarios con mitigación y prioridad. |
| `permissions-matrix-v1.md` | Inventario de los 33 endpoints (tipo, recurso, riesgo, sensibilidad), roles, matriz endpoint × rol, autorización centralizada con denegación por defecto y administración de usuarios. |
| `auth-architecture-v1.md` | Separación `Technician` / cuenta de usuario, comparativa de proveedores (Supabase Auth, Clerk, Auth0, Keycloak, ZITADEL), passkeys en Auth0 y administradores (§3.1), Supabase OAuth 2.1 Server frente al BFF (§3.2), arquitectura BFF con OIDC y cookie `HttpOnly`, flujos, CSRF, frontend, desarrollo y producción. |
| `audit-trail-architecture-v1.md` | Eventos, estructura, alternativas de persistencia, recomendación (Neo4j en la misma transacción), datos que nunca se registran, política ante fallos y retención. |
| `production-readiness-v1.md` | Referencia para producción (fuera del alcance académico): backend (entorno, CORS, cabeceras, limitación, tiempos, registros, health), AuraDB, frontend (CSP), despliegue de una instancia y lista de comprobación. |
| `adr-001-arquitectura-seguridad-v1.md` | Registro de las decisiones arquitectónicas principales. |
| `propuesta-modelo-v0.4.md` | Especificación mínima aprobada de `UserAccount`, `AuditEvent` y `REPRESENTS`. Convertida en el modelo oficial `docs/modelo-datos/modelo-grafo-v0.4.md`. |
| `auth0-setup-v1.md` | Configuración manual de Auth0 (Regular Web Application, URL de retorno y de cierre, RP-Initiated Logout), variables de `backend/.env` y registro de cuentas con `users:create`. |
| `demo-scenarios-v1.md` | Escenarios de demostración para `admin`, `operator` y `viewer`: pantalla, endpoint y resultado esperado. |
| `../pruebas/integracion-seguridad-v1.md` | Plan de la campaña de integración real con Auth0 y AuraDB (preparado, no ejecutado). |

## Alcance académico de implementación

Objetivo: demostrar con funcionalidades reales autenticación OIDC, identidad de usuarios, autorización por roles, protección de endpoints, sesiones, auditoría de operaciones y transacciones en Neo4j. No se pretende una plataforma empresarial ni lista para comercializarse.

### Funcionalidades que sí implementaremos

1. **Autenticación real con Auth0 Free y OIDC** (Authorization Code + PKCE, backend como cliente confidencial con `openid-client`). No es una pantalla de inicio de sesión simulada. MapaTI no almacena contraseñas.
2. **Tres roles**: `admin`, `operator`, `viewer`, administrados por MapaTI (no por Auth0). Se conservan las restricciones principales: `viewer` sin `email` de técnicos, escritura de técnicos y eliminación de incidentes solo `admin` (`permissions-matrix-v1.md`).
3. **Autorización centralizada en Express**: `authorize(permiso)` con tabla de permisos y denegación por defecto.
4. **Protección visual de rutas y operaciones en React** según los permisos de `GET /api/me` (la seguridad real sigue en el backend).
5. **Sesiones administradas por el backend**, compatibles con una sola instancia:
   - cookie de sesión opaca `HttpOnly`, `SameSite=Lax`, `Secure` en producción;
   - expiración por inactividad de 30 minutos y absoluta de 12 horas;
   - almacenamiento en memoria del proceso, con limpieza periódica de sesiones caducadas;
   - **reiniciar el backend cierra todas las sesiones**, y el diseño **depende de mantener una sola instancia**. No se añade almacenamiento distribuido de sesiones.
6. **Registro de operaciones importantes en Neo4j** (`AuditEvent`), dentro de la misma transacción que la escritura auditada, con política append-only de la aplicación (no inmutable frente a un administrador de Neo4j).

Cuentas: `UserAccount` separada de `Technician` (vínculo opcional `REPRESENTS`), dadas de alta por un script de línea de comandos con la identidad (`issuer`, `subject`) de Auth0. Especificación mínima en `propuesta-modelo-v0.4.md`.

**Sobre Auth0 Free**: es una elección para la **demostración académica** (OIDC estándar, páginas de inicio de sesión alojadas, 25 000 MAU). **No se afirma que Auth0 Free incluya Pro MFA**: según su página de precios, los «Pro MFA Factors» no están disponibles en Free (`auth-architecture-v1.md`, §3 y §3.1). La demostración no exige MFA ni passkeys.

### Características que quedan como mejoras futuras

Documentadas en el análisis, **no se implementarán** en el alcance académico:

- MFA obligatorio.
- Passkeys obligatorias para administradores (`auth-architecture-v1.md`, §3.1).
- Administración avanzada de usuarios (interfaz y API de `permissions-matrix-v1.md`, §6).
- Invitaciones complejas.
- Recuperación administrativa avanzada.
- Auditoría externa inmutable (`audit-trail-architecture-v1.md`, §4.1).
- SIEM.
- Alta disponibilidad.
- Despliegue distribuido.
- Políticas empresariales de retención.
- Configuración avanzada de infraestructura y AuraDB (`production-readiness-v1.md`).
- Endurecimiento de producción de la antigua fase 0 (limitación de frecuencia, registros estructurados con redacción, `trust proxy`), salvo lo que necesiten las fases 1–3.

## Roadmap de implementación académica

Cada fase empieza solo con instrucciones explícitas. Fases 1–3 implementadas en el código (pendientes de Auth0 real y de la migración en AuraDB); fase 4 con el guion preparado.

| Fase | Alcance | Resultado demostrable |
|---|---|---|
| **1. Authentication Foundation** (implementada en el código) | Integración con Auth0 (tenant de desarrollo), OIDC con `openid-client`, sesiones del backend (cookie, caducidades, limpieza), `UserAccount` (migración v0.4 mínima tras su aprobación), script de cuentas, `GET /api/me`, proxy de Vite para el mismo origen. | Iniciar y cerrar sesión con Auth0; una cuenta no habilitada o desactivada no entra; las rutas de `/api` responden 401 sin sesión. |
| **2. RBAC** (implementada en el código) | Roles, tabla de permisos, middleware `authorize()` con denegación por defecto, protección de todos los endpoints (incluido `GET /api/health/neo4j`), ocultación de `email` a `viewer`, restricciones por rol en el frontend. | Cada endpoint × rol devuelve el código esperado; la interfaz oculta lo que el rol no puede hacer. |
| **3. Audit Trail** (implementada en el código) | `AuditEvent` en las escrituras importantes, en la misma transacción (`runWrite`), eventos `denied` para escrituras rechazadas, consulta básica `GET /api/audit-events` (solo `admin`; el diseño la llamaba `GET /api/admin/audit`). | Una operación crea exactamente un evento; una transacción revertida no deja evento; el administrador consulta el historial por fecha, recurso o actor. |
| **4. Demo Readiness** | Cuentas de prueba para cada rol, escenarios demostrables, comprobación integral de permisos, documentación técnica para la exposición. | Guion de demostración reproducible con los tres roles. |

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
  Backend -- OIDC Authorization Code + PKCE --> IdP[IdP OIDC<br/>Auth0 Free, demostración]
  W --> N[(Neo4j AuraDB<br/>v0.3 + v0.4 propuesto)]
```

## Decisiones

Estado tras el cierre del diseño académico (2026-12-07). «Confirmada» significa aceptada para el diseño. Implementadas en Authentication Foundation V1: D-1 (en código; Auth0 real pendiente de configurar), D-2 (`UserAccount`), D-3, D-4, D-5 y D-11. En RBAC V1 y Audit Trail V1: D-2 (`AuditEvent`), D-6, D-7 y D-8.

| ID | Decisión | Estado | Alcance académico |
|---|---|---|---|
| D-1 | Proveedor de identidad | Confirmada para la demostración | Auth0 Free vía OIDC estándar, sin MFA ni passkeys obligatorias. Imponer passkeys a administradores (§3.1), Auth0 Essentials o Supabase Pro (§3.2) quedan como evaluación para producción. Salida: Keycloak u otro IdP OIDC. |
| D-2 | Modelo v0.4 | **Aprobada**; oficial en `docs/modelo-datos/modelo-grafo-v0.4.md` | `UserAccount` y `AuditEvent` implementados en el código (migración en AuraDB pendiente); `REPRESENTS` solo diseño. |
| D-3 | Cliente OIDC del backend | Confirmada | `openid-client`. |
| D-4 | Sesiones | Confirmada para el piloto | En memoria, cookie `HttpOnly` `SameSite=Lax` (`Secure` en producción), inactividad 30 min, absoluta 12 h, limpieza periódica. Se cierran al reiniciar; una sola instancia. |
| D-5 | Topología | Confirmada | Mismo origen (proxy de Vite en desarrollo; proxy inverso si se despliega). |
| D-6 | Privacidad de técnicos | Confirmada e implementada | `viewer` sin `email` (la propiedad no aparece en las respuestas); `name` y `specialty` visibles para usuarios autenticados. |
| D-7 | Eliminación de incidentes `open` | Confirmada e implementada | Solo `admin` (`incidents:delete`). |
| D-8 | Auditoría | Confirmada e implementada | `AuditEvent` en Neo4j en la misma transacción; fallo cerrado para escrituras del dominio; append-only por política de la aplicación. |
| D-9 | Retención | Mejora futura | Sin purga en la demostración (los eventos se conservan). Valores de referencia para producción: eventos 1 año, registros 30 días, sujetos a política organizacional. |
| D-10 | Limitación de frecuencia | Mejora futura | `express-rate-limit` cuando se endurezca para producción; fuera del alcance académico. |
| D-11 | Health checks | Confirmada e implementada | `GET /api/health` pública mínima (sin `uptimeSeconds`); `GET /api/health/neo4j` exige sesión desde la fase 1 y `system:health` (admin, operator) desde la fase 2. |
| D-12 | Nivel de AuraDB de producción | Aplazada | Mejora futura; la demostración usa la instancia actual. |

Discrepancia detectada: la especificación de esta fase menciona Zustand como gestor de estado, pero el frontend no lo usa (H: `frontend/package.json` solo tiene `@tanstack/react-query`, `cytoscape`, `react`, `react-dom`, `react-router`). El diseño no lo necesita: la identidad viene de `GET /api/me` a través de TanStack Query.

### Resoluciones finales del diseño (2026-12-07)

| Decisión | Estado del diseño | Implementación |
|---|---|---|
| Alta de cuentas mediante CLI | **Aprobada** | Implementada (`npm run users:create`); no ejecutada contra AuraDB |
| Registro de escrituras rechazadas con `outcome: denied` | **Aprobada** | Implementada (`authz.denied`, fallo abierto) |
| Modelo v0.4 mínimo | **Aprobado**; `modelo-grafo-v0.4.md` | `UserAccount` y `AuditEvent` en el código; migración pendiente |

**Alta de cuentas mediante CLI.** Proceso: (1) crear el usuario en Auth0; (2) obtener su `issuer` y `subject`; (3) ejecutar el script de MapaTI para registrar la `UserAccount`; (4) asignar explícitamente `admin`, `operator` o `viewer`; (5) solo las identidades registradas y activas pueden iniciar sesión. Reglas: sin registro público; sin creación automática de cuentas tras el inicio de sesión; sin contraseñas ni tokens almacenados; la identidad nunca se determina por email; el script no se expone por HTTP; rechaza duplicados de (`issuer`, `subject`) (o es idempotente si los datos coinciden); valida que el rol sea uno de los tres. Con él se prepararán las tres cuentas de demostración (fase 4).

**Escrituras rechazadas (`outcome: denied`).** Se registra un evento cuando un usuario **autenticado** intenta una **escritura** para la que no tiene permiso y el backend responde **403**. Se guarda en una transacción independiente; si falla, la respuesta sigue siendo 403 (nunca se convierte en 500) y solo se emite una advertencia técnica sin datos sensibles. No se registran 401, errores de validación ni otros errores HTTP. Si el recurso aún no existe (creación rechazada), `resourceId` se omite. Los eventos `success` de operaciones autorizadas se siguen escribiendo en la misma transacción que la modificación del dominio.

## Plan completo de referencia (producción)

Plan original de Security Architecture V1, conservado como referencia para un entorno de producción. **Para la implementación académica rige el roadmap anterior**; las fases de este plan no se ejecutarán tal cual.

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
