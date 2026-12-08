# MapaTI

**Sistema Web de Modelado de Infraestructura Tecnológica y Análisis de Impacto de Incidentes.**

> **Estado:** backend implementado: la API REST (Node.js + Express sobre Neo4j AuraDB) gestiona elementos, relaciones, incidentes y técnicos, con pruebas automatizadas. Las API de relaciones, incidentes, técnicos (incluida la edición) y análisis de impacto están validadas contra AuraDB en campañas de integración con la API real. El panel operativo (`GET /api/dashboard/summary`, solo lectura) está validado contra AuraDB solo con un grafo vacío. Frontend (React + Vite) implementado (V1): están disponibles el panel operativo (Dashboard), la gestión de elementos (Elements), la gestión de sus dependencias y conexiones (Relationships), el explorador gráfico (Graph Explorer, solo consulta), el análisis de impacto (Impact Analysis), la gestión de incidentes (Incidents) y la administración de técnicos (Technicians). Las escrituras de la interfaz no se han ejecutado contra AuraDB desde el navegador. **Autenticación (Authentication Foundation V1) implementada**: inicio de sesión con Auth0 mediante OIDC, sesiones del backend y toda la API protegida salvo `GET /api/health`; probada con un proveedor OIDC simulado. **RBAC V1 y Audit Trail V1 implementados en el código**: permisos por rol (`admin`, `operator`, `viewer`) en todos los endpoints y en la interfaz, y registro de auditoría (`AuditEvent`) de cada escritura en la misma transacción, consultable por `admin` en `/audit`; probados con pruebas automatizadas y dobles de Neo4j. **Pendiente:** configurar y probar Auth0 real, y ejecutar en AuraDB la migración (`db:init`: restricciones de `UserAccount` y `AuditEvent`, índices de auditoría) y el alta de cuentas.

## Descripción general

MapaTI es una aplicación web para modelar y administrar infraestructuras tecnológicas con una base de datos NoSQL orientada a grafos (Neo4j). Sirve para registrar dispositivos, servidores, servicios y las dependencias entre ellos, además de los incidentes y los técnicos asignados.

## Problema que busca resolver

En una infraestructura tecnológica, los componentes dependen unos de otros de formas que no siempre están documentadas. Cuando un componente falla, es difícil saber con rapidez qué otros servicios o equipos se verán afectados. Esto alarga el diagnóstico y la respuesta a los incidentes.

## Objetivo principal

Representar la infraestructura como un grafo y, cuando falle un componente, identificar qué elementos dependen de él de forma directa o indirecta (análisis de impacto).

## Tecnologías previstas

- JavaScript
- React + Vite (frontend)
- Node.js + Express (backend)
- Neo4j AuraDB
- Neo4j JavaScript Driver
- Cypher
- Git y GitHub

## Estructura del repositorio

```
MapaTI/
├── frontend/              # Aplicación React + Vite
├── backend/               # API Node.js + Express
├── docs/
│   ├── arquitectura/      # Decisiones y diagramas de arquitectura
│   ├── modelo-datos/      # Modelo de grafo: nodos, relaciones y reglas
│   ├── seguridad/         # Arquitectura de seguridad (autenticación, RBAC y auditoría implementados en el código)
│   └── pruebas/           # Planes y evidencias de pruebas
├── .gitignore
├── .gitattributes
├── README.md
└── CLAUDE.md              # Reglas de trabajo para el agente de implementación
```

## Requisito operativo

El backend debe ejecutarse como **una sola instancia** de Node.js: sin réplicas, sin autoescalamiento horizontal, sin Node.js Cluster y sin otros procesos que escriban en la misma base de Neo4j. Motivo y detalles: `docs/arquitectura/README.md`, «Arquitectura operativa».

## Estado actual del desarrollo

| Etapa | Estado |
|---|---|
| Preparación del repositorio y estructura | Completada |
| Backend (Express + Neo4j) | Implementado (detalle abajo) |
| Frontend (React + Vite) | Implementado (V1): panel operativo, gestión de elementos y de sus relaciones, explorador gráfico, análisis de impacto, gestión de incidentes y administración de técnicos (detalle abajo) |
| Análisis de impacto | Implementado (backend y frontend) |
| Authentication Foundation (Auth0/OIDC, sesiones, `UserAccount`) | Implementada en el código; Auth0 real y migración en AuraDB pendientes |
| RBAC (autorización por roles) | Implementado en el código (backend y frontend) |
| Audit Trail | Implementado en el código; restricción e índices pendientes en AuraDB |

Implementado en el backend:

- API REST con Node.js + Express y persistencia en Neo4j AuraDB.
- Gestión de `Element`: alta, consulta, listado, edición y ciclo de vida.
- Gestión de relaciones `DEPENDS_ON` (sin ciclos) y `CONNECTED_TO`.
- Gestión de `Incident`: registro sobre un elemento (`OCCURRED_ON`), consulta, listado, transiciones de estado y asignación de técnico (`ASSIGNED_TO`).
- Gestión de `Technician`: registro, consulta, listado, edición (`PATCH`), desactivación y reactivación. Validada contra AuraDB, también la edición (campaña del 2026-12-07).
- Análisis de impacto (`GET /api/elements/:id/impact`): dependientes activos de un elemento por `DEPENDS_ON`, hasta 10 niveles, con detección de truncamiento. Validado contra AuraDB.
- Panel operativo (`GET /api/dashboard/summary`): métricas agregadas de elementos, incidentes y técnicos, incidentes recientes y carga de los técnicos, sin datos personales. Solo lectura; validado contra AuraDB únicamente con el grafo vacío (detalle en `docs/arquitectura/api-dashboard.md`).
- Validación de entradas, errores HTTP uniformes y cola global de escritura.
- Autenticación (Authentication Foundation V1): OIDC con Auth0 (`openid-client`, Authorization Code + PKCE), `GET /auth/login`, `GET /auth/callback`, `POST /auth/logout`, `GET /api/me`; sesiones en memoria con cookie `HttpOnly` (30 min de inactividad, 12 h absolutas); `requireAuthenticated` en todo `/api` salvo `GET /api/health`; comprobación de `Origin` en las escrituras; cuentas `UserAccount` (modelo v0.4) registradas solo con `npm run users:create`. Detalle en `docs/arquitectura/api-autenticacion.md`.
- Autorización por roles (RBAC V1): tabla única de permisos (`backend/src/security/policy.js`), `authorize(permiso)` con denegación por defecto en cada ruta, `email` de técnicos oculto a `viewer`. Matriz en `docs/seguridad/permissions-matrix-v1.md`.
- Auditoría (Audit Trail V1): `AuditEvent` en la misma transacción que cada escritura (fallo cerrado), `authz.denied` para escrituras denegadas, `GET /api/audit-events` solo para `admin`. Append-only por política de la aplicación (no técnicamente inmutable). Detalle en `docs/arquitectura/api-audit.md`.
- Pruebas automatizadas (`npm test` en `backend/`).

Implementado en el frontend (`frontend/`):

- Base de la aplicación: React 19 + Vite, React Router, TanStack Query, CSS Modules. JavaScript, sin TypeScript.
- Cliente HTTP centralizado de mismo origen (rutas relativas `/api` y `/auth`, cookie de sesión `HttpOnly`) con errores uniformes, sin exponer detalles internos.
- Pantalla de acceso (`/login`), estado de sesión con `GET /api/me`, todas las páginas protegidas (con ruta de regreso) y «Cerrar sesión» en la barra superior. Sin restricciones por rol.
- **Dashboard** (panel operativo, `/`), con `GET /api/dashboard/summary`, `GET /api/health` y `GET /api/health/neo4j`:
  - cifras de elementos y técnicos (totales, activos, inactivos, por tipo) e incidentes (abiertos, en curso, activos, activos sin técnico), con enlaces a los listados filtrados cuando el filtro existe;
  - distribución por gravedad (barras CSS con texto accesible), carga de los técnicos e incidentes recientes con enlaces al incidente, elemento y técnico;
  - estado del backend y de Neo4j y accesos rápidos a los módulos;
  - estados de carga, error con reintento, vacío con accesos para crear y disponibilidad parcial; botón «Actualizar» sin sondeo periódico; el resumen se invalida tras las escrituras de elementos, incidentes y técnicos.
- **Gestión de elementos**:
  - inventario con búsqueda por nombre, filtros por tipo y estado, orden y paginación (`GET /api/elements`);
  - registro (`POST /api/elements`);
  - detalle con modo edición (`GET` y `PATCH /api/elements/:id`);
  - desactivación con confirmación y reactivación (`POST /api/elements/:id/deactivate` y `/reactivate`).

  Los formularios validan antes de enviar, muestran los errores del backend sin perder lo escrito, evitan envíos duplicados y avisan de los cambios sin guardar. No hay eliminación física.

  Las escrituras tienen un tiempo máximo de 60 s y nunca se reintentan solas. Si una no recibe respuesta, la interfaz indica que pudo aplicarse y vuelve a consultar el estado, sin darlo por definitivo. Detalles en `docs/arquitectura/frontend.md`.
- **Gestión de relaciones** desde el detalle de cada elemento:
  - «Este elemento depende de»: dependencias `DEPENDS_ON` del elemento hacia lo que necesita (`GET`, `POST` y `DELETE` de `/api/elements/:id/dependencies`), con los elementos que dependen de él aparte, solo para consulta;
  - «Elementos conectados»: conexiones `CONNECTED_TO`, sin dirección (`/api/elements/:id/connections`);
  - selector de elementos activos con búsqueda y paginación (`GET /api/elements`), confirmación de la baja (solo se elimina la relación, nunca un elemento) y mensajes del backend para autorrelaciones, duplicados, ciclos y elementos inactivos. Los ciclos los detecta el backend. Las escrituras siguen la misma política de 60 s, sin reintentos y con resultados no confirmados cuando falta la respuesta.
- **Explorador gráfico** (módulo Relaciones, `/relationships`), con Cytoscape.js:
  - mapa de dependencias `DEPENDS_ON` (con flecha del dependiente al requerido) y conexiones `CONNECTED_TO` (sin dirección);
  - expansión progresiva desde un elemento raíz elegido en un selector o con `?rootId=`; también se abre con «Explorar en mapa» desde el detalle del elemento;
  - solo consulta (`GET` de elementos, dependencias y conexiones);
  - vista alternativa en texto accesible por teclado;
  - no es una fotografía simultánea de toda la infraestructura: cada elemento se consulta por separado y se actualiza a mano.

  Detalles en `docs/arquitectura/graph-explorer.md`.
- **Análisis de impacto** (`/impact`), con `GET /api/elements/:id/impact` (solo consulta):
  - elección del elemento que falla con un selector paginado (nombre, tipo, estado, UUID) o con `?elementId=`, y desde el detalle del elemento («Analizar impacto»);
  - ejecución bajo demanda; resumen, afectados directos e indirectos con su profundidad, resultado truncado (límite de 10 niveles) y elemento inactivo (`ELEMENT_INACTIVE`) sin presentarlo como «0 afectados»;
  - sobre el mapa (`/relationships?rootId=…&impactId=…`): el elemento analizado y los afectados cargados se resaltan; los no cargados se listan aparte, sin inventar nodos ni relaciones. «Limpiar análisis» lo retira sin reiniciar el mapa.

  Detalles en `docs/arquitectura/impact-analysis-ui.md`.
- **Gestión de incidentes** (`/incidents`):
  - inventario con búsqueda por título, filtros por estado, gravedad y elemento, orden y paginación (`GET /api/incidents`), con el elemento afectado y el técnico de cada incidente;
  - registro sobre un elemento activo o inactivo (`POST /api/incidents`), también desde el detalle del elemento («Registrar incidente»); el elemento (`OCCURRED_ON`) no se puede cambiar después;
  - detalle con edición de título, descripción y gravedad (solo abiertos o en curso), ciclo de vida `open → in_progress → resolved → closed` sin saltos ni reapertura, y eliminación solo de incidentes abiertos (conserva el elemento y el técnico);
  - asignación, reasignación (una sola operación) y desasignación de **técnicos existentes y activos** (`ASSIGNED_TO`); un técnico desactivado conserva su asignación;
  - accesos desde el elemento afectado a su ficha, al análisis de impacto y al mapa (que sigue mostrando solo elementos).

  Las escrituras siguen la misma política de 60 s, sin reintentos y con resultados no confirmados cuando falta la respuesta.

  El módulo se carga **bajo demanda**, como el explorador gráfico: su código (≈ 46 kB) solo se descarga al abrir Incidentes, y el fragmento inicial queda en ≈ 449 kB (≈ 137 kB gzip), frente a ≈ 493 kB. Mientras se descarga, la sección muestra un estado de carga dentro del layout; si falla, un aviso con «Reintentar». La protección de cambios sin guardar se mantiene. Detalles en `docs/arquitectura/incidents-ui.md`.
- Pruebas automatizadas (`npm test` en `frontend/`).

- **Administración de técnicos** (`/technicians`):
  - listado con búsqueda por nombre, filtro Activos / Inactivos, orden por nombre y paginación (`GET /api/technicians`);
  - registro (`POST /api/technicians`) con email normalizado y único (409 conserva lo escrito);
  - detalle con edición de nombre, especialidad y email (`PATCH /api/technicians/:id`), desactivación con confirmación (las asignaciones se conservan) y reactivación;
  - comparte consultas y caché con el selector de asignación de los incidentes, que solo ofrece técnicos activos y nunca recibe el email.

  Se carga bajo demanda (≈ 23 kB). El modelo v0.3 no define fechas para los técnicos, así que no se muestran. Detalles en `docs/arquitectura/technicians-ui.md`.

Documentación de cada API en `docs/arquitectura/`. Frontend: `docs/arquitectura/frontend.md`.

**Seguridad:** la API exige una sesión iniciada con Auth0 (salvo `GET /api/health`) y un permiso según el rol de la cuenta en cada endpoint; las escrituras quedan auditadas. Es un proyecto académico: el inicio de sesión con Auth0 real y la migración en AuraDB aún no se han probado. Estado y diseño: `docs/seguridad/README.md`; guion de demostración: `docs/seguridad/demo-scenarios-v1.md`.

## Ejecución local

Requiere Node.js 24 o superior.

```bash
# Backend: configurar backend/.env a partir de backend/.env.example
# (variables AUTH0_*: docs/seguridad/auth0-setup-v1.md)
cd backend
npm install
npm run dev            # http://localhost:3000 (el navegador no lo usa directamente)

# Frontend (otra terminal): no necesita .env
cd frontend
npm install
npm run dev            # abrir http://localhost:5173
```

Mismo origen: el navegador solo usa `http://localhost:5173` y Vite reenvía `/api` y `/auth` al backend, de modo que la cookie de sesión es de ese origen y Auth0 vuelve a `http://localhost:5173/auth/callback`. Abrir el frontend con `localhost`, no con `127.0.0.1` (`FRONTEND_ORIGIN`).

Sin las variables `AUTH0_*`, el backend arranca en desarrollo pero no es posible iniciar sesión (la pantalla de acceso indica que el proveedor no está configurado). Para entrar hay que configurar Auth0 y registrar la cuenta con `npm run users:create` (con el backend detenido): `docs/seguridad/auth0-setup-v1.md`.

Pruebas: `npm test` en `backend/` y en `frontend/`. Build del frontend: `npm run build` en `frontend/`.

Despliegue (fuera del alcance académico): un proxy inverso sirve el build del frontend y reenvía `/api` y `/auth` al backend en el mismo origen; `NODE_ENV=production` exige la configuración de Auth0 completa. Detalles en `docs/arquitectura/api-autenticacion.md` y `docs/arquitectura/frontend.md`.
