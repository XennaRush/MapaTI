# Preparación para producción V1

**Estado: diseño.** No se ha desplegado nada ni se ha conectado a AuraDB en esta fase.

**Fuera del alcance académico** (`README.md`): este documento es la referencia para exponer MapaTI en producción. De él, la implementación académica solo usa lo que necesitan las fases 1–3 (cookies `Secure` si se despliega, mismo origen, una sola instancia). El resto son mejoras futuras.

Convenciones: **H** hecho verificado · **I** inferencia · **R** recomendación · **NV** no verificado.

## 1. Backend: estado actual y propuestas

| Tema | Estado actual (H) | Propuesta (R) | Impacto en el comportamiento |
|---|---|---|---|
| Variables de entorno | `config/env.js` exige `NEO4J_URI`, `NEO4J_USERNAME`, `NEO4J_PASSWORD`, `FRONTEND_ORIGIN`; valida `PORT`; nunca imprime valores. `NODE_ENV` se lee pero no cambia nada. | En `NODE_ENV=production`: exigir `FRONTEND_ORIGIN` con `https://`, `AUTH_MODE=required`, configuración OIDC completa, URI `neo4j+s://`; rechazar valores de ejemplo conocidos. | Solo afecta al arranque en producción. |
| CORS | Un origen exacto (`cors({ origin: env.frontendOrigin })`). | Mantener un origen exacto. Con el diseño de mismo origen (D-5) deja de ser necesario para la aplicación; mantenerlo cerrado. Añadir `credentials: true` solo si se usan orígenes distintos. | Ninguno con mismo origen. |
| Cabeceras de seguridad | `helmet()` por defecto; `x-powered-by` desactivado. | Mantener. En la API, CSP por defecto de Helmet es suficiente (respuestas JSON). La CSP importante es la del servidor de estáticos (§3). Activar HSTS solo detrás de HTTPS (Helmet lo envía por defecto). | Ninguno. |
| Limitación de frecuencia | No existe. | Limitador en memoria (correcto con una instancia): por cuenta autenticada (escrituras: p. ej. 60/min; `impact`: 30/min) y por IP para rutas sin sesión (`/auth/*`, `/api/health`). Con `express-rate-limit` y su almacén en memoria (D-10; correcto con una instancia). Respuesta 429 con mensaje fijo y `Retry-After`. | Nuevo código 429 en el contrato (documentar). |
| Proxy de confianza | No se configura `trust proxy`. | `app.set('trust proxy', <número de saltos exacto>)` según el alojamiento; nunca `true` sin más. | `req.ip` correcto para limitación y auditoría. |
| Fuerza bruta | No aplica (no hay inicio de sesión en MapaTI). | Delegada al IdP; limitar `/auth/login` y `/auth/callback` por IP. | — |
| Límites de peticiones | JSON ≤ 100 kB (H); validadores estrictos; paginación con máximo. | Mantener. Añadir límite de longitud de la URL en el proxy. | Ninguno. |
| Tiempos de espera | Cola: espera máxima y transacción de escritura con límite (H, `write-queue.js`, `run-write.js`); el servidor HTTP usa los valores por defecto de Node. | Fijar explícitamente `server.requestTimeout` y `headersTimeout` por debajo de los del proxy; tiempo máximo de las lecturas (`executeRead` con `timeout`). | Peticiones colgadas cortadas antes. |
| Errores | 500 genérico, sin mensaje del driver (H). | Añadir `requestId` en la respuesta de error y en el registro. | Campo nuevo opcional en errores (documentar). |
| Redacción de registros | Solo nombre y código del error (H); incluye `req.originalUrl` con la consulta (`threat-model-v1.md`, C-8). | Registros JSON estructurados con `requestId`, método, **ruta sin consulta**, estado, duración, `accountId`. Lista de redacción: `authorization`, `cookie`, `set-cookie`, `password`, `token`, `secret`, `email`. | Formato de registros. |
| Identificadores | UUID v4 (`randomUUID`) validados como UUID en las rutas (H). | Mantener; autorización antes de leer el recurso (403 no revela existencia). | — |
| Health checks | `/api/health` y `/api/health/neo4j` públicos; el segundo abre conexión y revela versión (H). | `/api/health`: liveness pública mínima (`status`), sin uptime si no se necesita. `/api/health/neo4j`: requiere sesión (`system:health`) o solo red interna del alojamiento. El indicador de la barra superior pasaría a usar `/api/me` + el health autenticado. | Cambia el contrato de health (decisión D-11). |
| Dependencias | `npm audit` 0 avisos (H); backend con rangos `^`, frontend con versiones exactas; lockfiles. | `npm audit` y `npm ci` en CI; revisar avisos semanalmente; cada dependencia nueva justificada (regla 8 de `CLAUDE.md`). | — |
| Separación de configuración | `.env` por carpeta, ignorado por Git (H). | Un juego de secretos por entorno en el gestor del alojamiento; nunca el `.env` de desarrollo en producción. | — |

## 2. Neo4j AuraDB

Datos de la documentación oficial (consultada 2026-12-07):

- Niveles: Free, Professional, Business Critical, Virtual Dedicated Cloud (H).
- Copias: Professional, diarias con 7 días de retención; Business Critical, diarias con 30 días y restauración horaria; VDC, más amplias; **Free solo snapshots manuales** (H).
- Filtrado de IP y endpoints privados: solo Business Critical y VDC (H).
- Cifrado: conexiones siempre cifradas (TLS 1.2/1.3); datos en reposo cifrados por el proveedor de nube (H).
- Control de acceso de grano fino (RBAC/PBAC/ABAC) listado en Business Critical; en Professional, **NV** si se pueden crear usuarios con roles restringidos.

Nivel actual de la instancia MapaTI-Development: **NV** (el servidor informa `5.27-aura` Enterprise, que no identifica el nivel comercial). Decisión D-12: **aplazada** hasta definir el entorno de producción y su presupuesto.

| Tema | Recomendación |
|---|---|
| Credenciales | Solo en el backend (ya es así, H). En producción, en el gestor de secretos; nunca en el frontend ni en el repositorio. |
| Mínimo privilegio | Si el nivel lo permite: un usuario de aplicación sin privilegios de administración de BD (sin gestión de usuarios ni de índices); las restricciones e índices los aplica `db:init` con una credencial administrativa usada solo en mantenimiento. Si no lo permite, aceptar el riesgo y compensarlo con rotación y control del secreto. |
| Rotación | Rotar la contraseña al menos al cambiar de personas con acceso y tras cualquier sospecha; procedimiento: cambiar en Aura → actualizar el secreto → reiniciar la única instancia (reinicio = breve indisponibilidad, sesiones cerradas). |
| Conectividad | `neo4j+s://` obligatorio. Filtrado de IP o endpoint privado si el nivel lo ofrece. |
| Restricciones | Las cuatro de unicidad existentes (`element_id_unique`, `incident_id_unique`, `technician_id_unique`, `technician_email_unique`) + las de v0.4 (`UserAccount.id`, `(issuer, subject)`, `AuditEvent.id`; `propuesta-modelo-v0.4.md`, §5). |
| Copias y recuperación | Producción en un nivel con copias automáticas; snapshot manual antes de cada migración (`db:init`, v0.4). Prueba de restauración en una instancia aparte antes de salir a producción. |
| Entornos | Instancias separadas para desarrollo y producción, con credenciales distintas. Nunca pruebas de integración contra producción. |
| Acceso directo | Acceso a la consola de Aura limitado, con MFA; nadie modifica datos de producción con Cypher directo salvo procedimiento documentado (saltarse la API salta la cola, la validación y la auditoría). |

## 3. Frontend

| Tema | Estado (H) | Propuesta (R) |
|---|---|---|
| XSS | React escapa; sin HTML crudo ni almacenamiento del navegador. | CSP estricta en el servidor de estáticos: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` (ajustar tras probar el build de Vite y Cytoscape). Además `X-Content-Type-Options`, `Referrer-Policy: same-origin`. |
| Tokens | No hay. | Con el BFF, el frontend nunca maneja tokens (`auth-architecture-v1.md`). |
| Rutas protegidas, sesión, caché | No existen. | `auth-architecture-v1.md`, §9. |
| Configuración | `VITE_API_BASE_URL` fijada al construir (H). | Con mismo origen, URL relativa `/api`. |
| Mapas de código | Vite no genera *sourcemaps* en producción por defecto (I). | Mantener sin *sourcemaps* públicos. |

## 4. Despliegue inicial propuesto (sin elegir proveedor)

```mermaid
flowchart LR
  U[Usuarios] -- HTTPS --> P[Proxy inverso / CDN<br/>TLS, HSTS, CSP,<br/>límite de tamaño]
  P -- "/" --> S[Estáticos del frontend<br/>dist/]
  P -- "/api, /auth" --> B[Backend Node.js<br/>1 instancia, reinicio automático]
  B -- neo4j+s --> N[(AuraDB producción)]
  B -- OIDC --> I[IdP]
  B -- stdout JSON --> L[Registros del alojamiento<br/>retención 30 días]
  M[Monitor externo] -- "GET /api/health" --> P
```

Requisitos para cualquier proveedor que se elija:

- **HTTPS** obligatorio con certificado gestionado; redirección 80 → 443; HSTS.
- **Dominio** propio (necesario para la cookie `__Host-`, la URL de retorno OIDC y la CSP).
- **Una sola instancia del backend**: réplicas = 1, sin autoescalado, y **estrategia de despliegue *recreate*** (parar la vieja antes de arrancar la nueva). Un despliegue *rolling* o *blue-green* crea temporalmente **dos instancias** escribiendo en la misma base, lo que rompe la serialización de la cola global (`docs/arquitectura/README.md`) y las sesiones en memoria. Coste aceptado: unos segundos de indisponibilidad por despliegue.
- **Reinicio automático** del proceso si cae (supervisor del alojamiento), con un único proceso.
- **Health checks** del alojamiento contra `GET /api/health` (liveness); no contra el health de Neo4j (un fallo de Aura no debe provocar reinicios en bucle).
- **Registros**: stdout JSON, retención 30 días, sin datos sensibles (§1).
- **Monitorización**: monitor externo de disponibilidad; alertas por tasa de 5xx, 503 de la cola (`WRITE_QUEUE_FULL`), 401/403 anómalos, fallos de escritura de auditoría.
- **Copias y restauración**: §2; además copia de la configuración (no de los secretos en claro).
- **Entornos**: desarrollo (local, Aura dev, IdP dev) y producción (Aura prod, IdP prod). Un entorno de *staging* es deseable pero opcional en el piloto.
- **Disponibilidad**: con una instancia, la disponibilidad depende de un solo proceso; es una limitación conocida de la arquitectura, no de este diseño. Escalar horizontalmente exige rediseñar la cola de escritura (fuera de alcance).

## 5. Lista de comprobación antes de exponer MapaTI a la red

- [ ] Autenticación obligatoria en todo `/api` excepto `GET /api/health` (P0).
- [ ] RBAC con denegación por defecto y pruebas de la matriz completa.
- [ ] HTTPS, dominio, cookie `__Host-`, CSP.
- [ ] Secretos en el gestor; `.env` de desarrollo ausente del servidor.
- [ ] Una instancia, despliegue *recreate*, reinicio automático.
- [ ] `trust proxy` ajustado; limitación de frecuencia.
- [ ] Aura de producción separada, con copias automáticas y restauración probada.
- [ ] Auditoría activa y consultable.
- [ ] `npm audit` sin avisos altos o críticos.
- [ ] Al menos dos administradores, con MFA, en MapaTI y en la consola del IdP.
