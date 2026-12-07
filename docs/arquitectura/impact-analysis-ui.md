# Interfaz de análisis de impacto (V1)

Interfaz del análisis de impacto en el frontend:

- la pantalla dedicada `/impact`;
- su integración con el detalle de cada elemento;
- su integración con el explorador gráfico (`/relationships`), como capa visual sobre el mapa.

Responde a la pregunta: **si falla un elemento, ¿qué elementos activos dependen de él, directa o indirectamente?**

Usa el endpoint existente sin cambios (`api-impacto.md`). No hay cambios en el backend, el modelo v0.3, las consultas Cypher ni los contratos. Es **solo de consulta**: no escribe y no usa la cola de escritura.

## Endpoint y contrato

`GET /api/elements/:id/impact` → 200 `{ status, data, warnings }`. Contrato completo en `api-impacto.md`.

| Campo de `data` | Uso en la interfaz |
|---|---|
| `elementId` | Debe coincidir con el elemento pedido; si no, es un error de forma. |
| `analyzed` | `false` → elemento inactivo: no hay métricas ni afectados que mostrar. |
| `affected[]` | `{ id, name, kind, depth, impactType }`, en el orden del backend (`depth`, `name`, `id`), que **no se altera**. |
| `depthLimit` | Límite mostrado («10 niveles»). |
| `truncated` | `true` → resultado parcial; `null` solo si `analyzed` es `false`. |

`services/api/impact.js` valida la respuesta antes de usarla. Cualquier desviación es un error de forma («El backend devolvió una respuesta inesperada.»), nunca datos:

- `depth` debe ser un entero entre 1 y `depthLimit`;
- `impactType` debe ser `direct` si `depth` es 1 e `indirect` en otro caso;
- ningún `id` puede repetirse;
- si `analyzed` es `true`, `truncated` es booleano; si es `false`, `affected` está vacío y `truncated` es `null`;
- `warnings` es una lista de `{ code, message }`.

`impact.test.js` construye las respuestas con `buildImpactData` y las advertencias reales del backend (solo se leen en la prueba).

**Advertencias** (se muestra su mensaje público y su código):

- `IMPACT_TRUNCATED`: resultado parcial.
- `ELEMENT_INACTIVE`: no se ejecutó el análisis.

**Errores:** los mensajes salen del cliente HTTP central.

| Caso | Mensaje |
|---|---|
| 400 | Mensaje del backend. |
| 404 | «Elemento no encontrado.» |
| 500 | «El servidor no pudo completar la operación. Inténtalo de nuevo más tarde.» |
| Red | «No se pudo conectar con el backend…» |
| Tiempo agotado | Mensaje propio del cliente. |

Nunca se muestran detalles internos ni de Neo4j.

**Estado del afectado:** el contrato no incluye `status`. Las listas muestran «Estado: Activo» porque el algoritmo **solo recorre elementos activos** (`api-impacto.md`, «Elementos activos e inactivos»): todo afectado estaba activo al ejecutar el análisis. No se consulta el estado de cada afectado por separado.

## Arquitectura

```
services/api/impact.js           # getImpact: petición y validación del contrato
utils/uuid.js                    # isUuid (compartido con el explorador)
features/impact/
├── impactModel.js               # transformaciones puras: resumen, separación, índice del overlay, cruce con el mapa, textos
├── useImpactAnalysis.js         # TanStack Query: ejecución bajo demanda, caché, cancelación
├── ImpactResults.jsx            # piezas compartidas: RanAt, ImpactWarnings, ImpactSummary, AffectedList
├── ImpactAnalysisPage.jsx       # pantalla /impact
└── impact.module.css
features/elements/ElementSearchPicker.jsx   # selector paginado (también lo usa el explorador como RootPicker)
features/graph/GraphImpactPanel.jsx         # panel del análisis en el explorador y leyenda del overlay
```

- El overlay del mapa **no se guarda en el estado del explorador**: se deriva en cada render del resultado vigente y de los nodos cargados.
- La pantalla y el explorador usan el **mismo hook y la misma API**.
- `/impact` no importa Cytoscape y se carga con la aplicación. El panel del explorador vive en el fragmento diferido del mapa.

## Pantalla `/impact`

**Sin `elementId`:** título, descripción y selector «Elige el elemento que presenta la falla» (`ElementSearchPicker` con `withFilters`). El selector:

- usa `GET /api/elements` con búsqueda por nombre (`search`, con espera de 300 ms), filtros de tipo (`kind`) y estado (`status`), `sortBy=name`, `limit=20` y paginación;
- no descarga el inventario;
- muestra en cada resultado el nombre, el tipo, el estado y el UUID (los nombres pueden repetirse);
- al elegir un elemento, solo navega.

**`/impact?elementId=<uuid>`:**

- Se recupera el elemento (`GET /api/elements/:id`, misma caché que el detalle) y se muestran su nombre, tipo, estado e identificador.
- El análisis **no se ejecuta solo**: hace falta pulsar «Analizar impacto», que lanza una sola petición.
- Durante la consulta, el botón pasa a «Analizando…» con `aria-disabled` y los clics se ignoran. No se usa `disabled`, que haría perder el foco (mismo criterio que el explorador). El área de resultado se marca `aria-busy` y muestra el estado de proceso.
- UUID mal formado: error sin peticiones. Elemento inexistente: 404 del detalle y ninguna llamada al análisis. Ambos ofrecen «Elegir otro elemento».
- Desde el detalle de un elemento, «Analizar impacto» abre `/impact?elementId=<id>`.

## Resultados

- **Ejecución:** «Resultado de la ejecución de las HH:MM:SS» y la aclaración de que no se actualiza solo. Es el resultado de **una** ejecución, no un monitoreo.
- **Resumen** (solo cifras del resultado):
  - elemento analizado;
  - total de afectados («Afectados encontrados (resultado parcial)» si está truncado);
  - directos e indirectos;
  - profundidad máxima encontrada («—» si no hay afectados);
  - límite del análisis.
- **Impactos directos** (`impactType = direct`) e **indirectos** (`indirect`), en listas HTML separadas. Cada afectado muestra:
  - nombre, tipo y estado;
  - clasificación escrita y profundidad («Nivel n»);
  - UUID;
  - enlace «Abrir detalle» a `/elements/:id`.
- **Profundidad:** número mínimo de dependencias hasta el elemento analizado (`depth`). Se muestra en cada afectado, sin suponer niveles iguales.
- **Sin afectados:** «Ningún elemento depende de «X»». Es un análisis ejecutado, distinto de «Todavía no se ha ejecutado el análisis».
- **Truncado:**
  - aviso «Resultado parcial» con el mensaje y el código `IMPACT_TRUNCATED`;
  - se aclara que solo se enumeran los afectados hasta 10 niveles y que el total son los encontrados, no todos los existentes;
  - **no se inventa** cuántos faltan: el servicio no lo informa.
- **Inactivo:**
  - aviso «No se ejecutó el análisis» con el mensaje y el código `ELEMENT_INACTIVE`;
  - sin resumen, sin «0 afectados» y sin enlace al mapa;
  - enlace a la ficha del elemento.
- **Volver a analizar:** el mismo botón pide otra vez el resultado al backend. Mientras consulta no se muestra el anterior, y el nuevo lo sustituye por completo. Si la nueva ejecución falla, se muestra el error y no el resultado anterior.
- **Navegación:** «Visualizar en el mapa» (solo con un análisis ejecutado) abre `/relationships?rootId=<id>&impactId=<id>`.

## Integración con el explorador gráfico

### Acción y panel

- El panel de un nodo seleccionado (sea o no la raíz) ofrece «Analizar impacto». Consulta el endpoint de ese nodo con el mismo hook y pone su id en `impactId`.
- El botón sigue el patrón de «Explorar relaciones»: «Analizando…» con `aria-disabled`, conserva el foco y no duplica peticiones.
- La sección **«Análisis de impacto»**, bajo el mapa, contiene:
  - el **elemento analizado** (nombre, tipo, estado y UUID; si no está en el mapa, se recupera su ficha y se indica);
  - la hora de ejecución, las advertencias y el resumen;
  - la **leyenda del overlay**;
  - **Afectados dentro del mapa**: resaltados, con su profundidad y clasificación, y un botón para seleccionarlos;
  - **Afectados fuera del mapa**: nombre, tipo, estado, profundidad, UUID y enlace a su ficha.
- Acciones siempre visibles: «Volver a analizar», «Limpiar análisis» y «Abrir en Análisis de impacto».
- Los afectados fuera del mapa **no se dibujan**: el mapa no ha consultado sus relaciones con los elementos cargados, y no se inventan nodos ni aristas. Tampoco se infieren rutas: compartir rama en el mapa no prueba una ruta completa.

### Overlay en Cytoscape

Adaptador puro (`impactModel.js`):

- `impactLookup(resultado)` → `{ analyzedId, byId: { [uuid]: { impactType, depth } } }`;
- `classifyLoaded(resultado, nodos)` → ids directos, ids indirectos, ids no cargados, profundidad por id y afectados dentro y fuera del mapa.

La correspondencia es **solo por UUID**, nunca por nombre.

| Clase | Nodo | Representación (además del color) |
|---|---|---|
| `impact-analyzed` | Elemento analizado | Forma de esquinas cortadas, fondo oscuro, texto «Elemento analizado» |
| `impact-direct` | `impactType = direct` | Borde grueso continuo, texto «Impacto directo · Nivel 1» |
| `impact-indirect` | `impactType = indirect` | Borde punteado, texto «Impacto indirecto · Nivel n» |
| `impact-none` | Cargado, sin impacto detectado | Atenuado |

Comportamiento:

- **Instancia:** el efecto del overlay solo cambia esas clases y la etiqueta de cada nodo, sobre la **misma instancia**. No crea ni quita elementos, no toca las aristas, no mueve nodos y no ejecuta la distribución.
- **Expansión:** los efectos de sincronización y de clases leen el overlay vigente. Los nodos que se incorporan después se clasifican solos, sin otra petición.
- **Volver a analizar:** sustituye por completo la clasificación anterior. Mientras se consulta y si la ejecución falla, no se muestra ninguna.
- **Limpiar análisis:** retira solo las clases y la línea de impacto. Conserva nodos, aristas, posiciones, selección, filtros y la caché de vecindades, y no hace peticiones.
- **Elemento inactivo:** no hay overlay; solo se muestra la advertencia.

### URL

`/relationships?rootId=<uuid>&impactId=<uuid>`:

- `rootId` es el elemento con el que empieza el mapa; `impactId`, el elemento analizado. Pueden coincidir o no, e `impactId` es opcional.
- Con `impactId` se inicia el mapa desde `rootId` y se ejecuta el análisis **una vez**, o se reutiliza el resultado en caché (por ejemplo, al llegar desde `/impact`). Después se activa el overlay.
- Sin `rootId`, `impactId` hace de raíz y la URL se completa con ambos (`replace`).
- **`impactId` mal formado:** aviso, ninguna petición de impacto y «Limpiar análisis» para corregirlo. El mapa funciona igual.
- **`impactId` inexistente:** el endpoint responde 404 y el panel muestra «Elemento no encontrado», sin reintentos. Si el elemento no está en el mapa, su ficha también se consulta para mostrar sus datos.
- Analizar otro nodo actualiza `impactId` y conserva `rootId`, sin remontar el mapa. Limpiar el análisis elimina solo `impactId`. Ninguno de los dos cambios añade entradas al historial.
- Recargar la página reconstruye el estado a partir de los parámetros.
- **Restablecer mapa** también limpia el análisis: el mapa vuelve a la raíz y el overlay desaparece (`impactId` sale de la URL). Así no queda un resaltado sobre un mapa que ya no tiene esos nodos.

## Caché y peticiones

TanStack Query, clave `['impact', id]`, separada de `['elements', …]`, `['relationships', …]` y `['graph', …]`. Ninguna de esas cachés se lee, se invalida ni se borra desde aquí.

- **Ejecución explícita** («Analizar impacto», «Volver a analizar»): `fetchQuery` con `staleTime: 0`, siempre contra el backend. Si ya hay una ejecución en curso del mismo elemento, se une a ella: no hay peticiones duplicadas. Sin reintentos automáticos (`retry: false`).
- **Carga desde la URL** del mapa (`impactId`): se usa el resultado en caché si existe y, si no, se pide una vez. La petición se lanza en una microtarea, para que el doble montaje de React StrictMode no lance ni cancele dos peticiones.
- **Retención:** mientras se muestra un elemento, un observador de TanStack Query (sin búsqueda automática) mantiene su consulta. Sin elemento no se crea ninguna consulta.
- **Cancelación:** al cambiar de elemento o abandonar la pantalla con una ejecución en curso, la consulta se queda sin observadores y TanStack Query la cancela. La señal aborta el `fetch`, el estado vuelve al anterior y una cancelación **nunca** se muestra como error.
- **Respuestas tardías:** el estado mostrado es siempre el del elemento actual. Una respuesta tardía de un análisis sustituido no puede reactivarlo: además, su petición ya se canceló.
- «Limpiar análisis» **no borra** la caché del análisis: no hay razón técnica para hacerlo, y volver a analizar es una acción explícita.

## Estados

| Estado | `/impact` | Explorador |
|---|---|---|
| Inicial | Selector, o datos del elemento y «Todavía no se ha ejecutado el análisis» | Sin sección de impacto |
| Cargando | «Analizando…», `aria-busy` | «Analizando…», sin overlay |
| Éxito | Resumen y listas | Resumen, listas y overlay |
| Vacío | «Ningún elemento depende de «X»» | Igual, sin afectados resaltados |
| Inactivo | Aviso `ELEMENT_INACTIVE`, sin métricas | Aviso, sin overlay |
| Truncado | Aviso de resultado parcial y «encontrados» | Igual |
| 400 / 404 / 500 / red | Error con mensaje público; «Volver a analizar» | Error; «Volver a analizar» (salvo 400/404) y «Limpiar análisis» |
| Cancelada | Vuelve al estado anterior, sin error | Igual |

## Accesibilidad

- **Texto y HTML:** todo el resultado está en HTML, con encabezados, listas, profundidad («Nivel n») y clasificación escritas. No depende del lienzo ni del color.
- **Panel lateral y lista del mapa:** muestran la clasificación de cada nodo («Impacto: Impacto directo · Nivel 1»). La descripción del lienzo (`role="img"`) menciona el análisis activo.
- **Regiones vivas** (`role="status"`), separadas de la del mapa: anuncian el inicio, el resultado (con el recuento dentro y fuera del mapa en el explorador), el análisis no ejecutado y la retirada del análisis. Los errores se anuncian como alerta.
- **Foco:**
  - Los botones de análisis no se desmontan mientras consultan y conservan el foco.
  - «Limpiar análisis» lleva el foco al encabezado del panel de selección; la sección de impacto desaparece.
  - Seleccionar un afectado desde el panel lleva el foco al encabezado del panel de selección.
  - Abrir la ficha de un afectado es un enlace normal.
- **Teclado:** todo funciona sin ratón (selector, análisis, enlaces).

## Rendimiento

- Cytoscape sigue en su fragmento diferido. `/impact`, el panel y Elementos no lo descargan.
- Activar, cambiar o limpiar el overlay recorre una vez los nodos cargados (O(n)) en un `cy.batch()`. Solo cambia clases y etiquetas: no hay distribución, no se reconstruyen estilos ni se recrea la instancia.
- Las expansiones no recorren el resultado del análisis: cada nodo nuevo se clasifica con una consulta al índice por UUID (O(1)).
- **Coste al crecer el grafo:** lineal en los nodos cargados por cada cambio de overlay, más el redibujado de Cytoscape. La legibilidad del overlay con muchos nodos no se ha evaluado en navegador.

## Limitaciones

- El resultado es el de una ejecución: no se actualiza solo. Si cambian las dependencias o el estado de los elementos, hay que volver a analizar. El backend no garantiza una instantánea entre sus consultas (`api-impacto.md`, «Consistencia de lectura»).
- Resultado truncado: no se sabe cuántos afectados faltan (el endpoint no lo informa).
- Los afectados fuera del mapa no se dibujan y no se cargan sus relaciones automáticamente. Para verlos en el mapa hay que explorarlos.
- El estado «Activo» de los afectados se deduce de la semántica del algoritmo, que solo recorre rutas de elementos activos; no se consulta su ficha.
- La legibilidad del overlay con grafos grandes no se ha comprobado exhaustivamente: la revisión en navegador se hizo con un mapa pequeño.
- El análisis parte de un elemento. No hay análisis desde un incidente: Incidents UI no existe.
- No distingue dependencias críticas de degradables (limitación del modelo, 10.8).
- No hay paginación de afectados: se muestran todos los que devuelve el endpoint.
- **Pruebas:** usan jsdom y Cytoscape headless. Comprueban clases, etiquetas y la instancia, pero no el dibujo.

## Pruebas

| Archivo | Cubre |
|---|---|
| `services/api/impact.test.js` | Respuesta correcta y orden, vacía, truncada, inactiva, UUID en mayúsculas, 400/404/500, red, cancelación (señal hasta `fetch`), 16 contratos inválidos. Respuestas construidas con el backend real. |
| `features/impact/impactModel.test.js` | Separación, resumen, advertencias, índice del overlay, clasificación por UUID (no por nombre), cruce con el mapa, textos y URL del mapa. |
| `features/impact/ImpactAnalysisPage.test.jsx` | Selector (búsqueda, tipo, estado, UUID, paginación por parámetros), selección por URL, UUID no válido, inexistente, ejecución manual con una petición, botón `aria-disabled` con foco, directos e indirectos con profundidad, vacío, truncado, inactivo, volver a analizar, fallo tras éxito, errores 400/404/500 y red, cancelación al salir y al cambiar de elemento, caché separada, StrictMode, teclado y navegación a la ficha, al mapa y desde el detalle del elemento. |
| `features/graph/GraphImpact.test.jsx` | `rootId` = `impactId`, sin `rootId`, recarga con parámetros, `impactId` no válido e inexistente. Análisis de la raíz y de otro nodo, sustitución, directos, indirectos, fuera del mapa, nodos incorporados al expandir, limpiar (conserva nodos, aristas y posiciones, sin peticiones ni distribución, foco), respuestas antiguas canceladas, inactivo, truncado, 500, volver a analizar con fallo. Expansión en curso, restablecer, salida con cancelación y destrucción de Cytoscape, StrictMode con una sola petición. |

El backend simulado de las pruebas (`test/utils.jsx`) calcula el impacto con la semántica documentada: búsqueda en anchura por `DEPENDS_ON` invertido, solo elementos activos, 10 niveles y truncamiento si algún dependiente está a 11. Los mocks existen **solo** en las pruebas.

**Comprobación de las protecciones:** se revirtió cada una y la prueba correspondiente falla sin ella:

- el arranque diferido en StrictMode;
- el observador (cancelación y retención);
- el efecto del overlay;
- las clases y la etiqueta al expandir;
- no mostrar el resultado anterior durante una consulta o tras un fallo, en el mapa y en `/impact`;
- `staleTime: 0` al volver a analizar;
- limpiar el overlay al restablecer;
- la comprobación de `elementId`;
- el foco al limpiar.
