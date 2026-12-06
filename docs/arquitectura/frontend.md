# Frontend

Interfaz web de MapaTI (`frontend/`). Consume la API REST del backend. No accede a Neo4j, no conoce credenciales y no guarda estado propio fuera del navegador.

**Estado:** base del frontend. Están disponibles el **Panel** (estado del backend y de Neo4j) y el **Explorador de elementos** (listado y detalle de solo lectura). Relaciones, Análisis de impacto, Incidentes y Técnicos aparecen en la navegación como «En desarrollo»: muestran una página informativa, sin datos ni acciones.

## Tecnologías

| Pieza | Versión | Motivo |
|---|---|---|
| JavaScript (ESM) + JSX | — | Decisión documentada del proyecto (CLAUDE.md, README: «JavaScript», «React + Vite»). Se usa JSDoc para documentar formas de datos. No se introduce TypeScript. |
| React | 19.3.1 | Decisión documentada. |
| Vite + `@vitejs/plugin-react` | 8.4.1 / 6.3.1 | Decisión documentada. Incluye CSS Modules y variables `VITE_*` sin dependencias adicionales. |
| React Router (`react-router`) | 8.5.3 | Rutas reales con URL compartible (`/elements?kind=server&page=2`), botón atrás y enlaces al detalle. |
| TanStack Query (`@tanstack/react-query`) | 5.108.6 | Estado remoto: caché por clave de consulta, cancelación de peticiones obsoletas, conservación de la página anterior al paginar, reintento controlado y actualización periódica del estado de salud. Evita reimplementar todo eso a mano. |
| Vitest + Testing Library + jsdom | 5.1.2 / 16.3.3 / 31.0.1 | Pruebas (solo desarrollo). Vitest reutiliza la configuración de Vite. |

Sin otras dependencias de ejecución. No se usa gestor de estado global (Redux, Zustand): el estado remoto vive en TanStack Query y el estado de los filtros en la URL. Tampoco hay biblioteca de iconos (SVG propios en línea), de componentes, de CSS ni de visualización de grafos. `npm audit`: 0 vulnerabilidades.

No hay linter configurado (tampoco en el backend). Queda como decisión pendiente.

## Estructura

```
frontend/
├── index.html
├── vite.config.js            # servidor localhost:5173 (strictPort) y configuración de Vitest
├── .env.example              # VITE_API_BASE_URL
├── public/favicon.svg
└── src/
    ├── main.jsx              # crea el cliente HTTP y el QueryClient; monta el router
    ├── app/
    │   ├── AppProviders.jsx  # ApiClientProvider + QueryClientProvider
    │   ├── AppRoutes.jsx     # tabla de rutas
    │   ├── modules.js        # registro de módulos (navegación, panel, páginas «en desarrollo»)
    │   └── queryClient.js    # política de reintentos y caché
    ├── components/
    │   ├── layout/           # AppLayout, Sidebar, Topbar
    │   └── common/           # Icon, StatusBadge, Pagination, ViewStates (error, vacío, esqueleto, encabezado)
    ├── features/
    │   ├── dashboard/        # DashboardPage, useHealth
    │   ├── elements/         # ElementsPage, ElementsFilters, ElementsTable, ElementDetailPage, listParams, useElements
    │   └── modules/          # ModulePlaceholderPage, NotFoundPage
    ├── services/api/         # client, config, contracts, elements, health, ApiClientContext
    ├── utils/format.js       # etiquetas en español, fechas, números, duraciones
    ├── styles/               # tokens.css (variables de diseño), global.css
    └── test/                 # setup y utilidades SOLO de pruebas
```

Cada funcionalidad vive en `features/<nombre>/`, con sus componentes, hooks y estilos. Lo compartido va en `components/`, `services/` y `utils/`. Un módulo nuevo añade su carpeta en `features/`, sus funciones de API en `services/api/` y su ruta en `AppRoutes.jsx`, y cambia `available` en `modules.js`.

## Rutas

| Ruta | Pantalla | API |
|---|---|---|
| `/` | Panel: estado del backend y de Neo4j y resumen de módulos | `GET /api/health`, `GET /api/health/neo4j` |
| `/elements` | Explorador de elementos | `GET /api/elements` |
| `/elements/:id` | Detalle de un elemento (solo lectura) | `GET /api/elements/:id` |
| `/relationships`, `/impact`, `/incidents`, `/technicians` | Página «En desarrollo» | ninguna |
| `*` | Página no encontrada | ninguna |

La barra superior consulta en todas las páginas `GET /api/health` y `GET /api/health/neo4j` (cada 30 s) para el indicador de conexión. Usa la misma caché que el panel.

## Cliente HTTP (`src/services/api/client.js`)

- **URL base:** `VITE_API_BASE_URL`, leída una vez en `main.jsx` (`config.js`) y normalizada sin barra final. Si falta o no es una URL `http(s)`, toda petición falla con un error de configuración y no se hace ninguna llamada de red. Ningún componente contiene direcciones.
- **Inyección:** el cliente llega a los hooks por contexto (`ApiClientProvider`). Las pruebas pasan uno con un `fetch` simulado. La aplicación no contiene mocks.
- **Peticiones:** envían `Accept: application/json`. Solo se añade `Content-Type: application/json` cuando hay cuerpo, así que los GET son peticiones CORS «simples» (sin *preflight*). Los parámetros `undefined`, `null` o vacíos no se envían.
- **Respuestas:** cuerpo JSON. `204` y cuerpos vacíos devuelven `null`.
- **Tiempo máximo:** 15 s para la respuesta completa (cabeceras y cuerpo), con `AbortController`. Una cancelación pedida por TanStack Query (la consulta ya no se necesita) se propaga tal cual y no se presenta como error.
- **Errores:** todo fallo es un `ApiError` con `kind`, `status`, `code`, `body` y un `message` apto para mostrar:

| `kind` | Cuándo | Mensaje mostrado |
|---|---|---|
| `config` | Falta `VITE_API_BASE_URL` | «La URL del backend no está configurada (VITE_API_BASE_URL).» |
| `network` | Sin respuesta: backend detenido, CORS rechazado, red | «No se pudo conectar con el backend. Comprueba que está en ejecución.» |
| `timeout` | Más de 15 s | «El backend no respondió a tiempo. Inténtalo de nuevo.» |
| `http` 4xx | Respuesta de error | El `message` público del backend (p. ej. «Elemento no encontrado.»). |
| `http` 503 | Cola de escritura, Neo4j | El `message` del backend, que es fijo y público. `code` se conserva (`WRITE_QUEUE_FULL`, `WRITE_QUEUE_TIMEOUT`). |
| `http` 500 y demás 5xx | Error del servidor | Mensaje propio. **Nunca** se muestra el texto recibido. |
| `parse` | Una respuesta 2xx que no es JSON o no tiene la forma documentada | «El backend devolvió una respuesta inesperada.» |

- **Validación de forma:** `elements.js` y `health.js` comprueban la estructura de cada respuesta antes de entregarla a la interfaz.
- **Reintentos** (`queryClient.js`): uno solo, y solo para `network`, `timeout` y `5xx`. Un 4xx no se reintenta.

## Contratos consumidos

El backend es la autoridad. `src/services/api/contracts.js` reproduce los catálogos y límites de `backend/src/validation/element.validation.js`, y `contracts.test.js` los compara con las constantes del backend: si el backend cambia, la prueba falla. Referencias completas: `api-elementos.md` y, para los módulos pendientes, `api-relaciones.md`, `api-incidentes.md`, `api-tecnicos.md` y `api-impacto.md`.

### `GET /api/health`

`200 { status: 'ok', service: 'mapati-backend', timestamp, uptimeSeconds }`. Si no hay respuesta, el panel muestra «Sin conexión».

### `GET /api/health/neo4j`

- `200 { status: 'ok', neo4j: 'connected', server, timestamp }`.
- `503 { status: 'error', neo4j: 'unreachable', message, timestamp }`: el panel lo muestra como estado «Sin conexión» con el mensaje del backend, no como fallo de la petición.

Otro 503 sin `neo4j: 'unreachable'` se trata como error.

### `GET /api/elements`

| Parámetro | Regla del backend | Qué hace el frontend |
|---|---|---|
| `page` | Entero positivo estricto (`^[1-9][0-9]*$`), predeterminado 1 | Se lee de la URL. Si no es válido, se usa 1. |
| `limit` | Entero 1–100, predeterminado 20 | Selector con 10/20/50/100. Un valor inválido en la URL vuelve a 20. |
| `kind` | Uno de `server`, `router`, `switch`, `computer`, `database`, `application`, `service`, `firewall`, `access_point`, `storage`, `other` | Selector cerrado. Un valor inválido en la URL se descarta. |
| `status` | `active` \| `inactive` | Selector cerrado. |
| `search` | Texto recortado, máx. 100 puntos de código; contiene, sin distinguir mayúsculas | Campo con `maxLength=100` y espera de 350 ms. Se recorta y se limita a 100 puntos de código. Vacío equivale a ausente. |
| `sortBy` | `name`, `kind`, `status`, `createdAt`, `updatedAt`; predeterminado `createdAt` | Selector. |
| `sortOrder` | `asc` \| `desc`; predeterminado `asc` para `name`/`kind`/`status` y `desc` para fechas | Selector. Al cambiar de campo se aplica su sentido predeterminado. |

Reglas adicionales del backend que el frontend respeta:

- Un parámetro **desconocido** o **repetido** se rechaza con 400. El frontend solo envía los siete parámetros anteriores, una vez cada uno.
- Valores de la URL del navegador no admitidos (mayúsculas, `page=0`, `limit=500`, parámetros repetidos o desconocidos) se descartan antes de llamar a la API.
- `contracts.test.js` pasa por la validación real del backend los estados producidos a partir de URL inválidas.

Respuesta `200 { status, data: Element[], pagination: { page, limit, total, totalPages, hasNextPage, hasPreviousPage } }`:

- `Element`: `{ id, name, kind, status, description?, location?, createdAt, updatedAt }`. `description` y `location` **se omiten** cuando no existen; la tabla muestra «—».
- Fechas: ISO 8601 con nueve decimales; se formatean recortando a milisegundos.
- Una página fuera de rango devuelve 200 con `data: []` y el `total` real; la interfaz ofrece volver a la página 1.
- Los botones de paginación se habilitan según `hasPreviousPage` y `hasNextPage`.

Errores: 400 con `message` (se muestra) y 500 (mensaje propio).

### `GET /api/elements/:id`

- `200 { status, data: Element }`.
- `400` «El identificador del elemento no es un UUID válido.» y `404` «Elemento no encontrado.»: se muestra el mensaje del backend, sin botón de reintento.
- Otros errores ofrecen reintento.

### Comprobación con el backend real (2026-12-06)

Backend local (`npm start`) y `vite preview` en `http://localhost:5173`. Solo peticiones GET, sin escrituras ni datos creados.

| Petición (con `Origin: http://localhost:5173`) | Resultado |
|---|---|
| `GET /api/health` | 200, forma esperada |
| `GET /api/health/neo4j` | 200, `neo4j: 'connected'` |
| `GET /api/elements?page=1&limit=20&sortBy=createdAt&sortOrder=desc` | 200, `data: []`, `total: 0` (base vacía) |
| `GET /api/elements?limit=101` | 400, mensaje público |
| `GET /api/elements/abc` | 400, mensaje público |
| `GET /api/elements/<uuid inexistente>` | 404, mensaje público |

Todas las respuestas incluyeron `Access-Control-Allow-Origin: http://localhost:5173`.

## CORS y origen

El backend (`backend/src/app.js`) admite **un solo origen**, `FRONTEND_ORIGIN` (en `backend/.env.example`: `http://localhost:5173`). Responde siempre con ese valor en `Access-Control-Allow-Origin`, de modo que el navegador bloquea cualquier otro origen.

Por eso:

- `vite.config.js` fija el servidor de desarrollo y `vite preview` en `localhost:5173` con `strictPort`: si el puerto está ocupado, Vite falla en lugar de elegir otro que CORS rechazaría.
- Hay que abrir la aplicación en **`http://localhost:5173`**, no en `http://127.0.0.1:5173`, que es un origen distinto y quedaría bloqueado.
- Si se sirve el frontend desde otro origen, hay que ajustar `FRONTEND_ORIGIN` en el `.env` del backend.

No se ha modificado el backend: no había bloqueo de integración.

## Estado remoto

TanStack Query, con claves `['health', 'backend' | 'neo4j']`, `['elements', 'list', params]` y `['elements', 'detail', id]`.

- El listado usa `placeholderData: keepPreviousData`: al paginar o filtrar, la tabla anterior sigue visible con un indicador de actualización.
- Si falla una actualización con datos ya mostrados, se muestra el error encima de la tabla sin borrarla.
- Caché: `staleTime` de 30 s y sin recarga al volver a la ventana.
- Salud: se actualiza cada 30 s y no se reintenta (el estado se muestra tal cual).
- Estado de los filtros: en la URL, la única fuente de verdad (`features/elements/listParams.js`). Cambiar un filtro, el orden o el tamaño de página vuelve a la página 1.

## Estilos e identidad visual

- **CSS Modules** por componente (incluidos en Vite) y **variables CSS** en `src/styles/tokens.css`. Sin frameworks de CSS.
- **Paleta:** base sobria azul marino y grises fríos, y un único acento verde azulado (conectividad del grafo). El verde, el gris y el rojo se reservan para estados reales (activo, inactivo, error).
- **Tipografía** del sistema (sin descargas externas) y monoespaciada para identificadores.
- **Estructura:** barra lateral oscura con secciones (General, Infraestructura, Operación); barra superior con la sección actual y los indicadores de conexión; área principal ancha (máx. 1440 px) con tarjetas y tablas.
- **Responsivo:**
  - por debajo de 1100 px (tableta), la barra lateral se compacta a iconos y el detalle pasa a una columna;
  - por debajo de 720 px, los indicadores ocultan su texto;
  - las tablas se desplazan horizontalmente si no caben.
- **Accesibilidad:** foco visible y regiones con nombre accesible; `aria-current` en la navegación y `role="alert"` en los errores; esqueletos ocultos a lectores de pantalla; `prefers-reduced-motion` respetado.
- **Animaciones:** solo el brillo de los esqueletos de carga, sin degradados decorativos.

## Variables de entorno

| Variable | Obligatoria | Ejemplo | Uso |
|---|---|---|---|
| `VITE_API_BASE_URL` | Sí | `http://localhost:3000` | URL base del backend, sin `/api` ni barra final. |

Vite incluye en el código del navegador **todas** las variables `VITE_*`. Por eso aquí solo puede haber valores públicos: nunca credenciales ni datos de Neo4j, que solo existen en el `.env` del backend.

`frontend/.env` y `frontend/.env.local` están excluidos por el `.gitignore` raíz.

## Ejecución local

```bash
# 1. Backend (otra terminal), con su .env configurado
cd backend
npm install
npm run dev            # http://localhost:3000

# 2. Frontend
cd frontend
cp .env.example .env   # VITE_API_BASE_URL=http://localhost:3000
npm install
npm run dev            # http://localhost:5173  (abrir con «localhost», no 127.0.0.1)
```

Requiere Node.js 24 o superior (`engines`).

## Build

```bash
cd frontend
npm run build          # genera dist/ (excluido de Git)
npm run preview        # sirve dist/ en http://localhost:5173
```

`VITE_API_BASE_URL` se fija **al construir**: para otro backend hay que volver a construir.

`dist/` es estático. Para servirlo en producción hace falta un servidor que devuelva `index.html` en cualquier ruta (enrutado del lado del cliente).

## Despliegue: consideraciones operativas

- **Origen admitido hoy:** el backend solo permite por CORS `http://localhost:5173` (`FRONTEND_ORIGIN` en `backend/.env.example`).
- **Desarrollo local:** el frontend debe ejecutarse y abrirse en esa dirección exacta (`npm run dev` o `npm run preview`, ambos fijados a `localhost:5173`).
- **Despliegue:** antes de publicar el frontend en otro dominio, hay que configurar el CORS del backend para ese dominio (`FRONTEND_ORIGIN` con el origen exacto, p. ej. `https://mapati.ejemplo.org`). Si no se hace, el navegador bloqueará todas las peticiones y la interfaz mostrará «No se pudo conectar con el backend». Esta etapa no modifica el backend ni su configuración CORS.
- **URL de la API en el build:** `VITE_API_BASE_URL` se incorpora al código durante `npm run build`; no se lee en tiempo de ejecución. Hay que generar un build por entorno con la URL de su backend, por ejemplo `VITE_API_BASE_URL=https://api.mapati.ejemplo.org npm run build`, o con un `.env.production` local no versionado.
- **Sin secretos:** el valor queda visible en el JavaScript publicado. Es una dirección pública, nunca una credencial.

## Pruebas

```bash
cd frontend
npm test               # vitest run
npm run test:watch
```

7 archivos y 92 pruebas, con `fetch` simulado y sin red:

| Archivo | Cubre |
|---|---|
| `services/api/client.test.js` | URL base, construcción de la consulta, JSON, 204, errores 400/404/500/502/503 con `code`, red, tiempo máximo (también durante la lectura del cuerpo), cancelación, falta de configuración, ausencia de `Content-Type` en GET. |
| `services/api/endpoints.test.js` | Endpoints de elementos y salud, validación de forma, 503 de Neo4j como estado. |
| `services/api/contracts.test.js` | Catálogos y límites comparados con el backend; los estados producidos por URL inválidas pasan la validación real del backend. |
| `features/elements/listParams.test.js` | Saneado de la URL (enteros estrictos, enumerados exactos, repetidos, desconocidos, búsqueda por puntos de código), ida y vuelta URL↔estado, reglas de página 1 y sentido predeterminado. |
| `features/elements/ElementsPage.test.jsx` | Esqueletos, tabla y opcionales; filtros, búsqueda con espera, orden, paginación y tamaño de página; vacío, sin coincidencias, página fuera de rango; error de red con reintento, 400 y 500; detalle, 404 y 400, volver conservando filtros. |
| `app/App.test.jsx` | Navegación, enlace activo, páginas «En desarrollo» sin llamadas a su API, 404 de ruta, barra superior; panel con Neo4j conectado, 503, backend detenido y sin configuración; política de reintentos. |
| `components/common/components.test.jsx` | Paginación, estados de error y vacío, insignias, formato de fechas y duraciones. |

## Limitaciones conocidas

- Solo lectura: no hay altas, ediciones ni cambios de estado de elementos desde la interfaz (la API sí los ofrece).
- Relaciones, Análisis de impacto, Incidentes y Técnicos no tienen interfaz todavía.
- Sin autenticación (no hay especificación).
- El panel no muestra conteos ni métricas: el backend no expone agregados, y no se calculan a partir de listados.
- La búsqueda distingue acentos (comportamiento del backend: «avila» no encuentra «Ávila»).
- Sin visualización de grafo ni linter.
- La URL de la API queda fijada al construir.
- Las pruebas usan jsdom; no hay pruebas de extremo a extremo en navegador.
