# Frontend

Interfaz web de MapaTI (`frontend/`). Consume la API REST del backend. No accede a Neo4j, no conoce credenciales y no guarda estado propio fuera del navegador.

**Estado:** están disponibles el **Panel** (estado del backend y de Neo4j) y la **gestión de elementos**: inventario con búsqueda, filtros, orden y paginación; registro; detalle con edición; desactivación y reactivación. Relaciones, Análisis de impacto, Incidentes y Técnicos aparecen en la navegación como «En desarrollo»: muestran una página informativa, sin datos ni acciones.

## Tecnologías

| Pieza | Versión | Motivo |
|---|---|---|
| JavaScript (ESM) + JSX | — | Decisión documentada del proyecto (CLAUDE.md, README: «JavaScript», «React + Vite»). Se usa JSDoc para documentar formas de datos. No se introduce TypeScript. |
| React | 19.3.1 | Decisión documentada. |
| Vite + `@vitejs/plugin-react` | 8.4.1 / 6.3.1 | Decisión documentada. Incluye CSS Modules y variables `VITE_*` sin dependencias adicionales. |
| React Router (`react-router`) | 8.5.3 | Rutas reales con URL compartible (`/elements?kind=server&page=2`), botón atrás y enlaces al detalle. Se usa como router de datos (`createBrowserRouter` + `RouterProvider`), necesario para `useBlocker` (protección de cambios sin guardar). |
| TanStack Query (`@tanstack/react-query`) | 5.108.6 | Estado remoto: caché por clave de consulta, cancelación de peticiones obsoletas, conservación de la página anterior al paginar, reintento controlado, actualización periódica del estado de salud y mutaciones con invalidación de caché. Evita reimplementar todo eso a mano. |
| Vitest + Testing Library + jsdom | 5.1.2 / 16.3.3 / 31.0.1 | Pruebas (solo desarrollo). Vitest reutiliza la configuración de Vite. |

Sin otras dependencias de ejecución; la gestión de elementos no añadió ninguna. No se usa gestor de estado global (Redux, Zustand): el estado remoto vive en TanStack Query, el estado de los filtros en la URL y el de los formularios en cada formulario. Tampoco hay biblioteca de formularios, de diálogos, de iconos (SVG propios en línea), de componentes, de CSS ni de visualización de grafos. `npm audit`: 0 vulnerabilidades.

No hay linter configurado (tampoco en el backend). Queda como decisión pendiente.

## Estructura

```
frontend/
├── index.html
├── vite.config.js            # servidor localhost:5173 (strictPort) y configuración de Vitest
├── .env.example              # VITE_API_BASE_URL
├── public/favicon.svg
└── src/
    ├── main.jsx              # crea el cliente HTTP, el QueryClient y el router de datos
    ├── app/
    │   ├── AppProviders.jsx  # ApiClientProvider + QueryClientProvider
    │   ├── routes.jsx        # tabla de rutas (objetos de ruta)
    │   ├── modules.js        # registro de módulos (navegación, panel, páginas «en desarrollo»)
    │   └── queryClient.js    # política de reintentos y caché
    ├── components/
    │   ├── layout/           # AppLayout, Sidebar, Topbar
    │   └── common/           # Icon, StatusBadge, Pagination, ViewStates, Notice, ConfirmDialog; form.module.css
    ├── features/
    │   ├── dashboard/        # DashboardPage, useHealth
    │   ├── elements/         # ElementsPage, ElementsFilters, ElementsTable, ElementDetailPage, ElementCreatePage,
    │   │                     # ElementForm, elementForm, listParams, useElements, useElementStatusAction
    │   └── modules/          # ModulePlaceholderPage, NotFoundPage
    ├── hooks/                # useUnsavedChangesGuard
    ├── services/api/         # client, config, contracts, elements, health, ApiClientContext
    ├── utils/format.js       # etiquetas en español, fechas, números, duraciones
    ├── styles/               # tokens.css (variables de diseño), global.css
    └── test/                 # setup y utilidades SOLO de pruebas
```

Cada funcionalidad vive en `features/<nombre>/`, con sus componentes, hooks y estilos. Lo compartido va en `components/`, `services/` y `utils/`. Un módulo nuevo añade su carpeta en `features/`, sus funciones de API en `services/api/` y su ruta en `routes.jsx`, y cambia `available` en `modules.js`.

## Rutas

| Ruta | Pantalla | API |
|---|---|---|
| `/` | Panel: estado del backend y de Neo4j y resumen de módulos | `GET /api/health`, `GET /api/health/neo4j` |
| `/elements` | Inventario de elementos, con acciones por fila | `GET /api/elements`; `POST /api/elements/:id/deactivate` \| `reactivate` |
| `/elements/new` | Registro de un elemento | `POST /api/elements` |
| `/elements/:id` | Detalle de un elemento con modo edición y ciclo de vida | `GET /api/elements/:id`, `PATCH /api/elements/:id`, `POST /api/elements/:id/deactivate` \| `reactivate` |
| `/relationships`, `/impact`, `/incidents`, `/technicians` | Página «En desarrollo» | ninguna |
| `*` | Página no encontrada | ninguna |

La barra superior consulta en todas las páginas `GET /api/health` y `GET /api/health/neo4j` (cada 30 s) para el indicador de conexión. Usa la misma caché que el panel.

## Cliente HTTP (`src/services/api/client.js`)

- **URL base:** `VITE_API_BASE_URL`, leída una vez en `main.jsx` (`config.js`) y normalizada sin barra final. Si falta o no es una URL `http(s)`, toda petición falla con un error de configuración y no se hace ninguna llamada de red. Ningún componente contiene direcciones.
- **Inyección:** el cliente llega a los hooks por contexto (`ApiClientProvider`). Las pruebas pasan uno con un `fetch` simulado. La aplicación no contiene mocks.
- **Peticiones:** envían `Accept: application/json`. Solo se añade `Content-Type: application/json` cuando hay cuerpo, así que los GET y los `POST` sin cuerpo (desactivar, reactivar) son peticiones CORS «simples» (sin *preflight*). `PATCH` y los `POST` con JSON sí generan *preflight*, que el backend atiende (ver «CORS y origen»). Los parámetros `undefined`, `null` o vacíos no se envían.
- **Respuestas:** cuerpo JSON. `204` y cuerpos vacíos devuelven `null`.
- **Tiempo máximo** para la respuesta completa (cabeceras y cuerpo), con `AbortController`:
  - lecturas (`GET`): 15 s;
  - escrituras (cualquier otro método): 60 s (`WRITE_TIMEOUT_MS`). El backend puede tardar legítimamente hasta 15 s en la cola de escritura (`WRITE_QUEUE_TIMEOUT_MS`) más 30 s de transacción (`NEO4J_WRITE_TRANSACTION_TIMEOUT_MS`); un límite menor abandonaría escrituras que el servidor todavía puede confirmar.
- **Cancelación:** una cancelación pedida por TanStack Query (la consulta ya no se necesita) se propaga tal cual y no se presenta como error.
- **Escrituras ambiguas:** si una escritura no recibe respuesta (red o tiempo agotado), no se sabe si el servidor la aplicó. Abortar la petición en el navegador no cancela la operación en el backend. El error lleva `ambiguous: true` y un mensaje que pide comprobar el estado antes de repetirla. Ver «Reconciliación de escrituras ambiguas».
- **Errores:** todo fallo es un `ApiError` con `kind`, `status`, `code`, `body` y un `message` apto para mostrar:

| `kind` | Cuándo | Mensaje mostrado |
|---|---|---|
| `config` | Falta `VITE_API_BASE_URL` | «La URL del backend no está configurada (VITE_API_BASE_URL).» |
| `network` | Sin respuesta: backend detenido, CORS rechazado, red | Lectura: «No se pudo conectar con el backend. Comprueba que está en ejecución.» Escritura: «…Si la operación llegó a enviarse, pudo haberse aplicado: comprueba el estado actual antes de repetirla.» |
| `timeout` | Más de 15 s (lectura) o 60 s (escritura) | Lectura: «El backend no respondió a tiempo. Inténtalo de nuevo.» Escritura: «…La operación pudo haberse aplicado: comprueba el estado actual antes de repetirla.» |
| `http` 4xx | Respuesta de error (400, 404, 409, 413…) | El `message` público del backend (p. ej. «Elemento no encontrado.», «El elemento ya está inactivo.»). |
| `http` 503 | Cola de escritura, Neo4j | El `message` del backend, que es fijo y público. `code` se conserva (`WRITE_QUEUE_FULL`, `WRITE_QUEUE_TIMEOUT`). |
| `http` 500 y demás 5xx | Error del servidor | Mensaje propio. **Nunca** se muestra el texto recibido. |
| `parse` | Una respuesta 2xx que no es JSON o no tiene la forma documentada | «El backend devolvió una respuesta inesperada.» |

- **Validación de forma:** `elements.js` y `health.js` comprueban la estructura de cada respuesta antes de entregarla a la interfaz.
- **Reintentos** (`queryClient.js`): en las consultas, uno solo, y solo para `network`, `timeout` y `5xx`; un 4xx no se reintenta. Las **mutaciones nunca se reintentan** automáticamente: repetir una escritura es decisión del usuario.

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

### `POST /api/elements`

Cuerpo: `name` y `kind` obligatorios; `description` y `location` opcionales. El backend asigna `id` (UUID v4), `status: 'active'`, `createdAt` y `updatedAt`, y rechaza con 400 cualquiera de esos campos si los envía el cliente, igual que los campos no reconocidos.

- El formulario envía `name` recortado, `kind` del catálogo y los opcionales recortados **solo si tienen contenido**. Nunca envía `id`, `status` ni fechas.
- `201 { status, data: Element }` (con cabecera `Location`). El elemento devuelto se guarda en la caché del detalle.
- Errores: 400 con el mensaje de validación, 413 si el cuerpo supera 100 kB, 503 de la cola (`WRITE_QUEUE_FULL`, `WRITE_QUEUE_TIMEOUT`) y 500. El backend no responde 409 en el alta (`name` no es único); la interfaz mostraría igualmente el mensaje de cualquier 4xx.

### `PATCH /api/elements/:id`

Campos editables: `name`, `kind`, `description`, `location` (backend: `ELEMENT_EDITABLE_FIELDS`). `id`, `status`, `createdAt` y `updatedAt` no se pueden modificar (400); el estado solo cambia con desactivar o reactivar.

- El formulario envía **solo los campos que cambian** respecto a la versión con la que empezó la edición (`buildUpdatePayload`). Un opcional vaciado se envía como `null`, que el backend interpreta como «eliminar la propiedad».
- Sin cambios no se envía nada: el backend rechazaría `{}` con 400, y el botón «Guardar cambios» está deshabilitado.
- Se pueden editar elementos activos e inactivos; editar no cambia el estado.
- `200 { status, data: Element }`; 400, 404 «Elemento no encontrado.», 503 y 500.
- Última escritura gana: el backend no tiene control optimista de concurrencia.

### `POST /api/elements/:id/deactivate` y `/reactivate`

- Se envían **sin cuerpo** y sin `Content-Type` (el backend admite ninguno o `{}`).
- `200 { status, data: Element, warnings: [{ code, message, … }] }`. La interfaz muestra el `message` de cada advertencia: `PENDING_INCIDENTS` (al desactivar con incidentes abiertos o en progreso) y `RETAINED_RELATIONSHIPS` (al reactivar un elemento que conserva relaciones).
- 409 con mensaje público: ya estaba en el estado de destino, ciclo de `DEPENDS_ON` al reactivar, integridad no verificable, o estado cambiado durante la operación. También 400, 404, 503 y 500.
- No existe eliminación física.

### Comprobación de contratos de escritura

En esta fase no se ejecutaron escrituras contra AuraDB. Los contratos de escritura se verifican así:

- `elementForm.test.js` pasa los cuerpos que genera el formulario por la validación **real** del backend (`validateCreateElementInput`, `validateUpdateElementInput`): todo formulario válido produce un cuerpo aceptado, con los mismos valores normalizados, y lo que el formulario rechaza también lo rechaza el backend.
- `contracts.test.js` compara `ELEMENT_EDITABLE_FIELDS` y los catálogos con las constantes del backend.
- El *preflight* CORS de `PATCH` y de `POST` con JSON se comprobó con el paquete `cors` del backend y su misma configuración (`origin: 'http://localhost:5173'`), en una aplicación aislada sin `.env` ni Neo4j: 204, `Access-Control-Allow-Methods: GET,HEAD,PUT,PATCH,POST,DELETE` y `Access-Control-Allow-Headers: content-type`.

### Comprobación con el backend real (2026-12-06, Frontend Foundation)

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

Con la configuración predeterminada del paquete `cors`, el *preflight* (`OPTIONS`) admite los métodos `GET`, `HEAD`, `PUT`, `PATCH`, `POST` y `DELETE` y refleja las cabeceras pedidas (`Content-Type`), así que las escrituras del frontend no necesitan cambios en el backend.

Por eso:

- `vite.config.js` fija el servidor de desarrollo y `vite preview` en `localhost:5173` con `strictPort`: si el puerto está ocupado, Vite falla en lugar de elegir otro que CORS rechazaría.
- Hay que abrir la aplicación en **`http://localhost:5173`**, no en `http://127.0.0.1:5173`, que es un origen distinto y quedaría bloqueado.
- Si se sirve el frontend desde otro origen, hay que ajustar `FRONTEND_ORIGIN` en el `.env` del backend.

No se ha modificado el backend: no había bloqueo de integración.

## Estado remoto

TanStack Query, con claves `['health', 'backend' | 'neo4j']`, `['elements', 'list', params]` y `['elements', 'detail', id]`.

### Consultas

- El listado usa `placeholderData: keepPreviousData`: al paginar o filtrar, la tabla anterior sigue visible con un indicador de actualización.
- Si falla una actualización con datos ya mostrados, se muestra el error encima de la tabla sin borrarla.
- Caché: `staleTime` de 30 s y sin recarga al volver a la ventana.
- Salud: se actualiza cada 30 s y no se reintenta (el estado se muestra tal cual).
- Estado de los filtros: en la URL, la única fuente de verdad (`features/elements/listParams.js`). Cambiar un filtro, el orden o el tamaño de página vuelve a la página 1.

### Mutaciones (`features/elements/useElements.js`)

| Hook | Endpoint | Éxito | 404, 409 o escritura ambigua |
|---|---|---|---|
| `useCreateElement` | `POST /api/elements` | El elemento devuelto se escribe en la caché del detalle; se invalidan todos los listados. | Se invalidan los listados. |
| `useUpdateElement` | `PATCH /api/elements/:id` | Ídem: detalle actualizado sin otra petición y listados invalidados. | Se invalidan el detalle y los listados (se vuelven a leer). |
| `useChangeElementStatus` | `POST …/deactivate` \| `reactivate` | Ídem. | Ídem. |

- **Listados:** se invalidan **todos** (`['elements', 'list']`), porque un cambio puede alterar filtros, orden, totales y páginas. Los visibles se vuelven a pedir al momento; los demás, al volver a mostrarse.
- **Errores:** un 400 o un 503 no tocan la caché (no se escribió nada). Un 404, un 409 o una escritura sin respuesta sí, porque el estado mostrado puede no ser el real. En el último caso, la lectura puede adelantarse a la escritura (ver «Reconciliación de escrituras ambiguas»).
- **Formularios:** el estado de cada formulario es local (`useState`). No hay estado global.

### Reconciliación de escrituras ambiguas

Tras una escritura sin respuesta, la interfaz:

1. **No la presenta como fallo.** El aviso dice que **no se pudo confirmar** («No se pudo confirmar el registro», «No se pudo confirmar si los cambios se guardaron», «No se pudo confirmar la desactivación de…»). Se muestra en tono de advertencia y se anuncia como alerta.
2. **Vuelve a leer el estado real:** invalida el detalle y los listados, que se piden de nuevo con `GET`.
3. **No presenta esa lectura como definitiva.** Un `GET` no pasa por la cola de escritura del backend, así que puede llegar **antes** de que termine la escritura original, que puede seguir en la cola o en su transacción. Por eso el aviso dice que el estado mostrado puede no reflejar todavía la operación y que debe comprobarse de nuevo antes de repetirla.
4. **No reintenta:** repetir la escritura es decisión del usuario.
   - En el alta, el aviso advierte del riesgo de duplicado: `name` no es único y el backend no tiene idempotencia entre peticiones distintas.
   - En la edición, repetir el guardado deja los mismos valores.
5. **Conserva el formulario** con lo escrito.

La semántica del backend no cambia: la interfaz no puede saber cuándo termina una escritura que ya no espera.

## Estilos e identidad visual

- **CSS Modules** por componente (incluidos en Vite) y **variables CSS** en `src/styles/tokens.css`. Sin frameworks de CSS.
- **Paleta:** base sobria azul marino y grises fríos, y un único acento verde azulado (conectividad del grafo). El verde, el gris y el rojo se reservan para estados reales (activo, inactivo, error).
- **Tipografía** del sistema (sin descargas externas) y monoespaciada para identificadores.
- **Estructura:** barra lateral oscura con secciones (General, Infraestructura, Operación); barra superior con la sección actual y los indicadores de conexión; área principal ancha (máx. 1440 px) con tarjetas y tablas.
- **Responsivo:**
  - por debajo de 1100 px (tableta), la barra lateral se compacta a iconos y el detalle pasa a una columna;
  - por debajo de 720 px, los indicadores ocultan su texto;
  - las tablas se desplazan horizontalmente si no caben.
- **Accesibilidad:**
  - foco visible y regiones con nombre accesible; `aria-current` en la navegación;
  - `role="alert"` en los errores y `role="status"` en los avisos de éxito o advertencia;
  - esqueletos ocultos a lectores de pantalla; `prefers-reduced-motion` respetado;
  - formularios con `<label>` asociado, `aria-required`, `aria-invalid` y errores enlazados con `aria-describedby`; foco en el primer campo con error;
  - diálogos `role="alertdialog"` con `aria-modal`, foco inicial en la opción segura (cancelar), foco atrapado con Tab, Escape para cancelar (salvo con la operación en curso) y foco devuelto al botón que lo abrió;
  - acciones de fila con nombre accesible completo («Desactivar SRV-WEB-01»).
- **Formularios y diálogos:** mismos controles, bordes y colores que la barra de filtros. El formulario usa dos columnas en escritorio y una por debajo de 720 px; el diálogo se ajusta al ancho disponible.
- **Animaciones:** solo el brillo de los esqueletos de carga, sin degradados decorativos.

## Gestión de elementos

### Operaciones disponibles

| Operación | Dónde | Endpoint |
|---|---|---|
| Consultar el inventario | `/elements` | `GET /api/elements` |
| Registrar | Botón «Registrar elemento» del inventario → `/elements/new` | `POST /api/elements` |
| Ver el detalle | Nombre del elemento → `/elements/:id` | `GET /api/elements/:id` |
| Editar | «Editar» en el detalle o en la fila del inventario (abre el detalle en modo edición) | `PATCH /api/elements/:id` |
| Desactivar | Botón contextual (elementos activos), en el detalle o en la fila, **con confirmación** | `POST /api/elements/:id/deactivate` |
| Reactivar | Botón contextual (elementos inactivos), en el detalle o en la fila, sin confirmación | `POST /api/elements/:id/reactivate` |

No existe eliminación física (modelo 6.14): la baja es la desactivación.

### Formularios (`ElementForm`, `elementForm.js`)

- **Campos:** exactamente los que admite el backend: Nombre y Tipo (obligatorios), Descripción y Ubicación (opcionales). No hay campos de estado, identificador ni fechas.
- **Alta:** el tipo empieza sin seleccionar. Una nota indica que el backend asigna el identificador y las fechas y registra el elemento como activo.
- **Edición:** el formulario parte de la versión mostrada al pulsar «Editar». Si un opcional se vacía, se elimina. «Guardar cambios» solo se habilita si hay cambios reales (los espacios iniciales y finales no cuentan).

### Validación

- **Antes de enviar**, solo las reglas que documenta el backend: nombre no vacío tras recortar y tipo del catálogo. Los errores se muestran junto a cada campo, el foco va al primero y no se hace ninguna petición.
- **Sin longitudes máximas inventadas:** ni el backend ni el modelo v0.3 las definen. El único límite es el tamaño del cuerpo (100 kB, error 413), que se muestra como cualquier otro error del servidor.
- **Normalización:** recorte de espacios y omisión de opcionales vacíos, igual que el backend.
- **El servidor decide:** cualquier 4xx se muestra con su mensaje público en un aviso dentro del formulario. **Lo escrito se conserva:** el formulario no se desmonta ni se limpia.

### Prevención de envíos duplicados

- Bloqueo síncrono (`useRef`) además del estado `isPending` de la mutación. Un doble clic o Intro repetido produce **una** petición.
- Mientras se envía:
  - los campos y botones se deshabilitan;
  - el botón muestra «Registrando…» o «Guardando…»;
  - en desactivar, el diálogo muestra «Desactivando…», sus botones se deshabilitan y Escape no lo cierra.
- En el inventario solo puede haber **una** operación de estado a la vez: todas las acciones de estado se deshabilitan hasta que termine.

### Cambios sin guardar (`hooks/useUnsavedChangesGuard.js`)

- **Cancelar:** con cambios, el formulario pide confirmación («¿Descartar los cambios?»).
- **Navegar dentro de la aplicación** (menú, enlaces, atrás): se bloquea con `useBlocker` hasta confirmar «Salir sin guardar».
- **Cerrar o recargar la pestaña:** aviso nativo del navegador (`beforeunload`).
- Tras guardar o registrar, salir ya no pide confirmación.

### Ciclo de vida

- **Botón contextual:** «Desactivar» para elementos activos y «Reactivar» para los inactivos, en el detalle y en cada fila.
- **Desactivar:** pide confirmación. El diálogo explica que es una baja lógica que conserva relaciones e incidentes y que los elementos inactivos no participan en el análisis de impacto.
- **Resultado:** aviso de éxito o, si el backend devuelve advertencias, aviso de advertencia con su texto.
- **Conflictos (409):** se muestra el mensaje del backend y se vuelven a leer el detalle y los listados. La interfaz pasa a reflejar el estado real (p. ej. el botón cambia a «Reactivar»).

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

9 archivos y 153 pruebas, con `fetch` simulado y sin red:

| Archivo | Cubre |
|---|---|
| `services/api/client.test.js` | URL base, construcción de la consulta, JSON, 204, errores 400/404/413/500/502/503 con `code`, red, tiempo máximo (también durante la lectura del cuerpo), cancelación, falta de configuración, ausencia de `Content-Type` en GET y en POST sin cuerpo, tiempo de escritura y escrituras ambiguas. |
| `services/api/endpoints.test.js` | Endpoints de elementos (listado, detalle, alta, edición, desactivar y reactivar sin cuerpo, advertencias, 409) y salud; validación de forma; 503 de Neo4j como estado. |
| `services/api/contracts.test.js` | Catálogos, campos editables y límites comparados con el backend; los estados producidos por URL inválidas pasan la validación real del backend. |
| `features/elements/listParams.test.js` | Saneado de la URL (enteros estrictos, enumerados exactos, repetidos, desconocidos, búsqueda por puntos de código), ida y vuelta URL↔estado, reglas de página 1 y sentido predeterminado. |
| `features/elements/elementForm.test.js` | Validación previa, normalización, cuerpos de alta y edición (solo cambios, `null` al vaciar), ausencia de longitudes inventadas; cuerpos generados aceptados por la validación real del backend. |
| `features/elements/ElementsManagement.test.jsx` | Alta: correcta, validaciones, opcionales, 400, 409 genérico, 503, sin respuesta (no confirmada, aviso de duplicado, sin reintento), envíos duplicados, «Registrar otro», caché e inventario actualizado. Cambios sin guardar: cancelar, menú lateral (`useBlocker`), `beforeunload`. Edición: guardado de solo los cambios, cancelación, validación, 400, 404, sin respuesta (no confirmada, relectura, sin reintento), guardado en curso, elemento inactivo, edición desde la fila. Ciclo de vida: confirmación, desactivar, advertencias, reactivar, 409 con relectura, sin respuesta (no confirmada, estado releído provisional, sin reintento), acciones desde el inventario. Accesibilidad de diálogo y formulario. |
| `features/elements/ElementsPage.test.jsx` | Esqueletos, tabla y opcionales; filtros, búsqueda con espera, orden, paginación y tamaño de página; vacío, sin coincidencias, página fuera de rango; error de red con reintento, 400 y 500; detalle, 404 y 400, volver conservando filtros. |
| `app/App.test.jsx` | Navegación, enlace activo, páginas «En desarrollo» sin llamadas a su API, 404 de ruta, barra superior; panel con Neo4j conectado, 503, backend detenido y sin configuración; política de reintentos. |
| `components/common/components.test.jsx` | Paginación, estados de error y vacío, avisos (`Notice`), insignias, formato de fechas y duraciones. |

## Limitaciones conocidas

- Las escrituras de la interfaz no se han ejecutado contra AuraDB (restricción de esta fase): se validan con pruebas de contrato contra la validación real del backend y con un backend simulado en las pruebas.
- Edición concurrente: última escritura gana (el backend no tiene control optimista). El formulario no detecta que otro usuario haya cambiado el elemento mientras se edita.
- Escrituras ambiguas: la interfaz no puede confirmar su resultado. La relectura puede adelantarse a una escritura aún en curso, y en el alta repetir puede crear un duplicado.
- Las advertencias de desactivar y reactivar se muestran como texto. No enlazan con incidentes ni relaciones, que aún no tienen interfaz.
- El comportamiento responsivo se ha revisado en CSS, no con pruebas automatizadas: jsdom no aplica media queries.
- Relaciones, Análisis de impacto, Incidentes y Técnicos no tienen interfaz todavía.
- Sin autenticación (no hay especificación).
- El panel no muestra conteos ni métricas: el backend no expone agregados, y no se calculan a partir de listados.
- La búsqueda distingue acentos (comportamiento del backend: «avila» no encuentra «Ávila»).
- Sin visualización de grafo ni linter.
- La URL de la API queda fijada al construir.
- Las pruebas usan jsdom; no hay pruebas de extremo a extremo en navegador.
