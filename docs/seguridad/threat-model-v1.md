# Modelo de amenazas V1

**Estado: diseño.** Auditoría del código en `develop` `522db56` (2026-12-07). Marco: STRIDE aplicado a escenarios concretos de MapaTI.

**Actualización (Authentication Foundation, RBAC V1 y Audit Trail V1):** las mitigaciones académicas de C-1 (sesión obligatoria), C-2 (permisos por rol con denegación por defecto), C-3 (`email` oculto a `viewer`), C-4 (`AuditEvent` con actor en cada escritura y `authz.denied`) y C-6 (`/api/health/neo4j` con sesión y `system:health`) están implementadas en el código y probadas con dobles; falta su verificación con Auth0 real y AuraDB (`docs/pruebas/integracion-seguridad-v1.md`). C-5 y C-7…C-9 siguen abiertos como mejoras futuras. Los hechos de las tablas siguientes describen el código auditado en `522db56`.

Alcance académico (`README.md`): la implementación cubrirá autenticación, roles, autorización, sesiones y auditoría (mitigaciones de C-1…C-4 y C-6). Las mitigaciones propias de producción de este documento (MFA o passkeys obligatorias, limitación de frecuencia, endurecimiento de registros y proxy, copias, alertas) se conservan como **mejoras futuras**.

Convenciones: **H** = hecho verificado en el código o en la configuración del repositorio · **I** = inferencia · **R** = recomendación. No se declara ninguna vulnerabilidad sin evidencia.

## 1. Sistema auditado

```mermaid
flowchart LR
  U[Navegador<br/>React SPA] -- "HTTPS (en producción)<br/>JSON, sin credenciales" --> B[Backend Express<br/>una sola instancia]
  B -- "neo4j+s (TLS)<br/>un único usuario de BD" --> N[(Neo4j AuraDB)]
  X[Cliente directo<br/>curl, scripts] -- "mismas rutas,<br/>sin pasar por el frontend" --> B
  subgraph TB1["Límite de confianza 1"]
    B
  end
  subgraph TB2["Límite de confianza 2"]
    N
  end
```

Superficie (H):

- 33 endpoints HTTP (`permissions-matrix-v1.md`, §1), ninguno con identidad.
- `helmet()` con valores por defecto y `x-powered-by` desactivado (`app.js`).
- CORS de un único origen, `FRONTEND_ORIGIN` (`app.js`, `config/env.js`). CORS limita qué **páginas web** pueden leer las respuestas; no impide que un cliente directo llame a la API.
- Cuerpo JSON limitado a 100 kB (`express.json({ limit: '100kb' })`).
- Errores centralizados: los ≥500 devuelven «Error interno del servidor.» y registran solo nombre y código del error (`middleware/error-handler.js`).
- Cola global de escritura: concurrencia 1, máximo 50 en espera, después 503 (`infrastructure/write-queue.js`).
- Identificadores `randomUUID()` de `node:crypto` (`services/*.service.js`).
- Cypher parametrizado. Las únicas interpolaciones construyen `ORDER BY` desde listas cerradas precalculadas al cargar el módulo y `LIMIT` desde constantes (`repositories/*.js`).
- Credenciales de Neo4j por variables de entorno validadas al arrancar, sin imprimir valores (`config/env.js`). `.env` está ignorado por Git y **nunca** se ha confirmado en el historial (`git log --all -- '*/.env'` vacío). `backend/.env.example` contiene solo valores de ejemplo.
- `npm audit` (2026-12-07): 0 vulnerabilidades conocidas en `backend` y en `frontend`.
- Frontend sin `dangerouslySetInnerHTML`, `innerHTML`, `localStorage`, `sessionStorage` ni `document.cookie` (búsqueda en `frontend/src`). React escapa el texto. Cytoscape dibuja en `<canvas>`.

## 2. Activos

| Activo | Por qué importa |
|---|---|
| Grafo de infraestructura (elementos, `DEPENDS_ON`, `CONNECTED_TO`) | Mapa de la organización; su alteración falsea el análisis de impacto. |
| Incidentes (títulos, descripciones, estados) | Revelan fallos activos y debilidades. |
| Datos personales de técnicos (nombre, email, especialidad) | Sujetos a protección de datos. |
| Credenciales de Neo4j | Dan control total de la base (ver §6, T-19). |
| Disponibilidad de la cola de escritura | Un solo proceso serializa todas las escrituras. |
| Futuro: identidades, roles y registro de auditoría | Base de la responsabilidad («quién hizo qué»). |

## 3. Clasificación de la información

| Nivel | Contenido | Impacto si se expone |
|---|---|---|
| **S1 Pública** | Nombre del servicio, uptime (`GET /api/health`). | Despreciable. |
| **S2 Interna** | Versión de Neo4j (`GET /api/health/neo4j` → `Neo4j/5.27-aura`), estado de la conexión, catálogos; `Technician.specialty` (ver la tabla de campos de `Technician`). | Bajo: facilita el reconocimiento. |
| **S3 Confidencial de infraestructura** | Nombres, tipos, `description` y `location` de elementos; topología (`DEPENDS_ON`, `CONNECTED_TO`); resultados de impacto («qué cae si cae X»); incidentes abiertos y sus descripciones; métricas del panel. | **Alto**: un atacante obtiene el mapa de puntos únicos de fallo y los incidentes en curso. |
| **S4 Datos personales** | `Technician.email` (contacto, acceso restringido); `Technician.name` y las asignaciones (quién atiende qué), como datos personales de uso operativo; futuro: cuentas de usuario, IP en registros. | **Alto** (legal y de privacidad). |
| **S5 Secretos** | Credenciales de Neo4j; futuros secretos del proveedor de identidad. | **Crítico**. |

Campos de `Technician` (R; la clasificación no cambia el contrato actual de la API):

| Campo | Clase | Quién lo ve (futuro) | Justificación |
|---|---|---|---|
| `email` | **S4**, contacto | `operator`, `admin` (`technicians:read-contact`) | Dato de contacto directo; no es necesario para consultar ni para saber quién atiende un incidente. |
| `name` | **S4**, uso operativo | Todos los roles autenticados | Identifica a una persona, pero es el mínimo imprescindible para coordinar (ya aparece en incidentes y en el panel). Se expone solo a usuarios autenticados y nunca en registros ni en la auditoría (allí, ids). |
| `specialty` | **S2**, interna (reclasificada) | Todos los roles autenticados | Describe un área de trabajo («Redes», «Bases de datos»), no a la persona: por sí sola no la identifica ni permite contactarla, y ayuda a entender quién atiende qué. Sigue sin salir del sistema: solo usuarios autenticados, fuera de registros. |

La combinación nombre + especialidad sigue siendo dato personal (identifica a alguien en un contexto); por eso todo el recurso exige sesión y su exportación o registro sigue las reglas de minimización.

Respuestas que necesitan protección adicional (I/R):

- Endpoints de técnicos (27, 29): contienen `email` (S4). Ya hoy el email solo aparece ahí, nunca en el resumen `technician` de los incidentes ni en el panel (H: `api-tecnicos.md`; prueba del panel). Propuesta (D-6): ocultarlo a `viewer`; `name` y `specialty` visibles para todos los roles autenticados.
- Impacto (15) y dependencias (9): S3. Son el activo más valioso para un atacante.
- `description` de elementos e incidentes es **texto libre**: puede contener IP, contraseñas pegadas por error o datos personales. No debe copiarse a registros ni a la auditoría (`audit-trail-architecture-v1.md`, §5).

## 4. Riesgos confirmados en el código (H)

| ID | Riesgo | Evidencia | Severidad si se despliega fuera de un equipo local |
|---|---|---|---|
| **C-1** | Sin autenticación: cualquiera con acceso de red lee y modifica el grafo, los incidentes y los técnicos. | `app.js`: los routers se montan sin middleware de identidad. | **Crítica** |
| **C-2** | Sin autorización: no hay distinción entre lectura y escritura. | Ídem. | **Crítica** (en cuanto haya más de un usuario) |
| **C-3** | Datos personales sin control de acceso: `email` de técnicos en `GET /api/technicians` y `/:id`. | `technician.repository.js`, `api-tecnicos.md`. | Alta |
| **C-4** | Sin trazabilidad de actor: ninguna escritura registra quién la hizo; la eliminación de incidentes es física. | `incident.repository.js` («Eliminación física»), ausencia de cualquier registro de actor. | Alta |
| **C-5** | Sin limitación de frecuencia: un cliente puede llenar la cola de escritura (50 en espera) y provocar 503 para todos, o lanzar análisis de impacto en bucle. | `write-queue.js` (límite global, no por cliente); no hay limitador en `app.js`. | Media |
| **C-6** | `GET /api/health/neo4j` sin protección abre una comprobación contra Neo4j por petición y revela la versión. | `health.routes.js` (`checkConnection` → `getServerInfo`). | Baja-media |
| **C-7** | Sin `trust proxy`: detrás de un proxy inverso, `req.ip` sería la IP del proxy; un limitador por IP lo trataría todo como un solo cliente. | Ausencia de `app.set('trust proxy', …)`. | Media (al añadir limitación) |
| **C-8** | Los registros de error incluyen `req.originalUrl` con la cadena de consulta (términos de búsqueda, UUID). | `error-handler.js`. | Baja |
| **C-9** | El backend se conecta con un único usuario de Neo4j con los privilegios que tenga en Aura; no hay usuario de solo lectura para las lecturas. | `config/neo4j.js` (`auth.basic` con una sola credencial). | Media (depende del nivel de Aura, §6 T-19) |

No se encontró evidencia de: inyección Cypher, XSS en el frontend, secretos en el repositorio o en su historial, dependencias con vulnerabilidades conocidas, filtrado de trazas internas en las respuestas.

## 5. STRIDE por categoría (resumen)

| Categoría | Situación actual | Mitigación principal |
|---|---|---|
| **S**poofing | No hay identidad que suplantar: cualquiera es «el sistema». | OIDC con proveedor gestionado, validación JWT (`auth-architecture-v1.md`). |
| **T**ampering | Cualquiera modifica el grafo (C-1). | RBAC centralizado con denegación por defecto (`permissions-matrix-v1.md`). |
| **R**epudiation | Sin actor ni historial (C-4). | Auditoría en la misma transacción que el cambio (`audit-trail-architecture-v1.md`). |
| **I**nformation disclosure | S3/S4 sin control (C-1, C-3); versión de Neo4j (C-6). | Autenticación, ocultar `email` a `viewer`, health detallado protegido. |
| **D**enial of service | Cola global saturable (C-5). | Limitación por identidad e IP, límites de tamaño ya existentes, despliegue de una instancia con reinicio automático. |
| **E**levation of privilege | No aplica hoy (no hay privilegios); riesgo futuro: rol en el token sin control, última cuenta admin. | Rol leído de MapaTI, no de un claim editable por el usuario; protección del último admin. |

## 6. Escenarios

Escala: Probabilidad (B/M/A) e Impacto (B/M/A/C) → Severidad. Prioridad: **P0** antes de cualquier despliegue accesible por red · **P1** en la fase correspondiente · **P2** mejora posterior.

| ID | Escenario | Activo | Vector | Impacto | Prob. | Sev. | Mitigación | Prior. |
|---|---|---|---|---|---|---|---|---|
| T-1 | Acceso no autorizado a la aplicación | Todo | Llamada directa a la API (C-1) | C | A (si expuesta) | **Crítica** | Autenticación obligatoria en todo `/api` salvo `GET /api/health`; despliegue sin API expuesta hasta entonces. | P0 |
| T-2 | Usuario con permisos excesivos | Grafo, técnicos | Todos los usuarios con el mismo poder (C-2) | A | A | **Alta** | Roles mínimos (`viewer` por defecto en invitaciones), revisión periódica de roles. | P1 |
| T-3 | Usuario de solo lectura modifica infraestructura | Grafo | Petición directa a un endpoint de escritura | A | M | **Alta** | `authorize()` en el backend; el frontend solo oculta botones. Pruebas de matriz por rol. | P1 |
| T-4 | Desactivación de elementos críticos | Análisis de impacto | `POST …/deactivate` (oculta dependientes del impacto) | A | M | **Alta** | `elements:lifecycle` solo `operator`/`admin`; auditoría con estado anterior; advertencias ya existentes en la respuesta. | P1 |
| T-5 | Eliminación indebida de incidentes | Registro de incidentes | `DELETE /api/incidents/:id` (físico) | M | M | **Media-alta** | `incidents:delete` **solo `admin`** (D-7); evento de auditoría con copia de campos no sensibles; solo `open` (regla actual). | P1 |
| T-6 | Asignación a técnicos no autorizados | Asignaciones | `PUT …/technician` con un UUID cualquiera | M | B | Media | Regla actual: solo técnicos activos (409). Permiso `incidents:assign`; auditoría de reasignaciones. | P1 |
| T-7 | Acceso a información personal | Emails y nombres de técnicos | `GET /api/technicians` (C-3) | A | A (si expuesta) | **Alta** | Autenticación; `email` solo con `technicians:read-contact`; minimización en registros y auditoría (§3, campos de `Technician`). | P0/P1 |
| T-8 | Suplantación de usuarios | Identidad | Credenciales robadas, phishing | A | M | **Alta** | Proveedor gestionado; autenticación fuerte obligatoria para `admin` (mejora futura: passkey o factor fuerte según el proveedor, `auth-architecture-v1.md` §3.1), bloqueo por intentos, sesiones cortas. | P1 |
| T-9 | Robo o filtración de tokens | Sesión | XSS, almacenamiento persistente del navegador, registros | A | M | **Alta** | Tokens solo en memoria, nunca en `localStorage`; access token corto (≤ 15 min recomendado); rotación de refresh token con detección de reutilización; redacción de `Authorization` en registros; CSP en el frontend. | P1 |
| T-10 | CSRF | Escrituras | Petición desde otro sitio con credenciales ambientales | A | **B** con Bearer | Baja | Con `Authorization: Bearer` (diseño recomendado) el navegador no envía la credencial automáticamente: CSRF no aplica. Si en el futuro se usan cookies de sesión (BFF): `SameSite=Lax`/`Strict`, comprobación de `Origin` y cabecera personalizada. | P1 (verificar) |
| T-11 | XSS | Sesión, datos | Texto libre (`description`, `title`, nombres) renderizado | A | B | Media | Hoy React escapa y no hay HTML crudo (H). Añadir CSP estricta en el servidor estático, regla de revisión: prohibido `dangerouslySetInnerHTML`. | P1 |
| T-12 | Inyección (Cypher, cabeceras) | Base de datos | Parámetros de consulta y cuerpos | C | **B** | Baja | Ya mitigado (H): Cypher parametrizado, listas cerradas para `ORDER BY`, validadores estrictos que rechazan parámetros desconocidos. Mantener como regla de revisión. | — |
| T-13 | Fuerza bruta de credenciales | Cuentas | Intentos repetidos de inicio de sesión | A | M | Media | El inicio de sesión ocurre en el proveedor (bloqueo y detección propios); MapaTI nunca recibe contraseñas. | P1 |
| T-14 | Denegación de servicio | Cola de escritura, Neo4j | Ráfagas de escrituras o de análisis de impacto (C-5) | M | M | Media | Limitación por identidad (escrituras y `impact`) y por IP (no autenticadas), `trust proxy` correcto (C-7), límites de tamaño existentes, protección del proveedor de alojamiento. | P1 |
| T-15 | Enumeración de identificadores | Recursos | Probar UUID para detectar existencia (404 vs 403) | B | B | Baja | UUID v4 aleatorios (H). Autorización evaluada antes de leer el recurso: 403 no revela existencia. | P2 |
| T-16 | Manipulación de solicitudes | Reglas de negocio | Cuerpos, métodos o parámetros alterados | M | M | Baja-media | Ya mitigado en gran parte (H): validación estricta, campos desconocidos → 400, transiciones validadas en el servicio. Añadir: el rol nunca se toma del cuerpo ni de un claim editable. | P1 |
| T-17 | Uso directo de endpoints sin el frontend | Todo | `curl` con un token válido | M | A | Media | Por diseño: el backend es la única barrera; ninguna regla depende del frontend. | P1 |
| T-18 | Exposición de errores | Información interna | Mensajes de error del driver | B | B | Baja | Ya mitigado (H): 500 genérico, registro sin mensaje del driver. Añadir identificador de petición. | P2 |
| T-19 | Filtración de credenciales / compromiso de Neo4j | Base de datos completa | `.env` copiado, registros, equipo comprometido, credencial reutilizada | C | B-M | **Alta** | Gestor de secretos del alojamiento; nunca credenciales en el frontend (H); rotación; usuario de mínimo privilegio **si el nivel de Aura lo permite** (RBAC de Neo4j documentado como funcionalidad Enterprise; Aura lista control de acceso de grano fino en Business Critical); filtrado de IP / endpoints privados solo en Business Critical y VDC; instancias separadas por entorno; snapshots. | P0 (secretos) / P1 |
| T-20 | Abuso de health checks | Neo4j, reconocimiento | Peticiones repetidas a `/api/health/neo4j` (C-6) | B | M | Baja | `/api/health` mínimo y público (liveness); `/api/health/neo4j` autenticado (`system:health`) o limitado; el frontend ya lo consulta cada 30 s (ajustar tras la autenticación). | P1 |
| T-21 | Dependencias vulnerables | Backend/frontend | Paquetes con vulnerabilidades o comprometidos | A | M | Media | Hoy 0 avisos (H); versiones exactas en el frontend, lockfiles; `npm audit` en CI; actualizaciones periódicas; minimizar dependencias nuevas. | P1 |
| T-22 | Configuración incorrecta del despliegue | Todo | CORS abierto, HTTP sin TLS, dos instancias del backend, `.env` de desarrollo en producción | A | M | **Alta** | Validación de entorno estricta en producción (orígenes `https://`, modo de autenticación obligatorio), despliegue con estrategia *recreate* (nunca dos instancias), lista de comprobación de `production-readiness-v1.md`. | P0 |
| T-23 | Escalada por cuenta del proveedor de identidad | Identidad | Compromiso de la consola del proveedor | C | B | Media | MFA en la consola del proveedor, mínimo de administradores, roles autoritativos en MapaTI (no en metadatos del proveedor editables por el usuario). | P1 |
| T-24 | Pérdida del último administrador | Administración | Degradación o desactivación | M | B | Baja | Comprobación transaccional bajo la cola global; procedimiento de recuperación fuera de banda. | P1 |

## 7. Supuestos y límites de este análisis

- Hoy MapaTI se ejecuta en local (`FRONTEND_ORIGIN` de ejemplo `http://localhost:5173`). Las severidades de C-1…C-3 son **críticas en cuanto la API sea accesible por red**; en un equipo local de un único desarrollador el riesgo efectivo es bajo (I).
- No se ha auditado la cuenta de Aura (nivel contratado, usuarios de la consola, red): no se ha conectado a AuraDB en esta fase.
- No hay pruebas de penetración; este documento es revisión de código y diseño.
