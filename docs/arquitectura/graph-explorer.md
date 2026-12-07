# Infrastructure Graph Explorer (V1)

Explorador gráfico de la infraestructura en la ruta `/relationships` del frontend. Muestra elementos (`Element`) y sus relaciones `DEPENDS_ON` y `CONNECTED_TO` en un mapa interactivo que se amplía **paso a paso** desde un elemento raíz.

Es **solo de consulta**: no crea, modifica ni elimina datos. Las relaciones se gestionan en el detalle de cada elemento (`frontend.md`, «Gestión de relaciones»), que no cambia.

## Objetivo y alcance

- Ver de forma gráfica qué elementos dependen de cuáles y cuáles están conectados, a partir de uno elegido.
- Incluye: nodos `Element`; relaciones `DEPENDS_ON` y `CONNECTED_TO`.
- No incluye: `Incident`, `Technician`, `OCCURRED_ON`, `ASSIGNED_TO`, escrituras, expansión global ni recursiva.
- El **análisis de impacto** se muestra sobre el mapa como una capa (overlay) con `?impactId=`. No lo calcula el mapa: viene del endpoint del backend. Detalle en `impact-analysis-ui.md`.
- No hay cambios en el backend, el modelo v0.3, los endpoints ni los contratos.

## Biblioteca: Cytoscape.js

| Pieza | Versión | Licencia | Motivo |
|---|---|---|---|
| `cytoscape` | 3.35.0 (exacta) | MIT | Modelo de grafo, renderizado en canvas, eventos, zoom y distribución `breadthfirst` incluidos. Sin dependencias propias. |

- Se usa **directamente** con React: `useRef` para el contenedor y para la instancia, `useEffect` para crearla y sincronizarla.
- **Ciclo de vida:** una instancia por montaje. Al desmontar se llama a `cy.removeAllListeners()` y después a `cy.destroy()`. `destroy()` no vacía el emisor de eventos de Cytoscape: sin el primer paso, los manejadores `tap` seguirían enlazados a la instancia destruida. Con React StrictMode (como en `main.jsx`), el montaje doble de desarrollo crea una primera instancia, la limpia por completo y deja una sola viva.
- Sin wrapper (`react-cytoscapejs` u otro), sin extensiones de distribución y sin otras bibliotecas de grafos.
- La ruta se carga bajo demanda (`lazy` del router). Al abrirla por URL se muestra `RouteLoading` dentro del layout, y si su fragmento no se puede descargar, `RouteErrorPage` (compartidos con Incidentes; ver `frontend.md`, «Carga diferida»). Build de producción:

  | Fragmento | Tamaño | Gzip |
  |---|---|---|
  | `GraphExplorerPage-*.js` (explorador + Cytoscape + panel de impacto) | ~475 kB | ~150 kB |
  | `GraphExplorerPage-*.css` | ~6 kB | ~2 kB |
  | `index-*.js` (carga inicial, incluye `/impact`; Incidentes va en su propio fragmento diferido) | ~449 kB | ~137 kB |

  El fragmento inicial no contiene Cytoscape: solo lo importa de forma dinámica, e `index.html` no lo precarga. El Panel, Elementos, Análisis de impacto e Incidentes no lo descargan. El build no da advertencias.
- `npm audit`: 0 vulnerabilidades.

## Arquitectura

```
features/graph/
├── graphModel.js         # transformación pura (sin React ni Cytoscape)
├── neighborhood.js       # carga de la vecindad de un elemento (dos endpoints en paralelo)
├── useGraphExplorer.js   # estado del explorador (reducer) y expansión con TanStack Query
├── GraphCanvas.jsx       # ÚNICO módulo que importa cytoscape
├── GraphExplorer.jsx     # barra de herramientas, leyenda, panel de detalle, lista textual
├── RootPicker.jsx        # selector del elemento raíz (usa features/elements/ElementSearchPicker)
├── GraphImpactPanel.jsx  # sección «Análisis de impacto» y leyenda del overlay (impact-analysis-ui.md)
├── GraphExplorerPage.jsx # página: rootId e impactId en la URL, carga de la raíz, errores
└── graph.module.css
```

Flujo: `GraphExplorerPage` → `GraphExplorer` (usa `useGraphExplorer`) → `GraphCanvas` refleja el estado en Cytoscape. El estado del grafo es la única fuente de verdad. Cytoscape solo lo dibuja y devuelve los toques (`tap`) como selección.

## Contratos consumidos

Todo pasa por el cliente HTTP central (`services/api/client.js`), con la validación de forma ya existente en `services/api/elements.js` y `relationships.js`.

| Endpoint | Uso |
|---|---|
| `GET /api/elements?page&limit=20&search&sortBy=name&sortOrder=asc` | Selector de raíz. Sin filtro de estado: aparecen activos e inactivos. `search` ≤ 100 y `limit` ≤ 100 (límites del backend). |
| `GET /api/elements/:id` | Carga de la raíz indicada en `?rootId=`. |
| `GET /api/elements/:id/dependencies` | `{ elementId, dependsOn[], dependents[] }`. |
| `GET /api/elements/:id/connections` | `{ elementId, connections[] }`. |
| `GET /api/elements/:id/impact` | Solo con análisis de impacto (`impactId`); ver `impact-analysis-ui.md`. |

Cada vecino trae `{ id, name, kind, status }`. El explorador no muestra otras propiedades.

## Transformación (`graphModel.js`)

```
GraphNode = { id, name, kind, status, isRoot }
GraphEdge = { id, type, source, target, directed }
```

- **Identidad:** el UUID (en minúsculas). Nunca el nombre: dos elementos con el mismo nombre son dos nodos.
- `dependsOn` de A, con vecino B: `A → B`, id `DEPENDS_ON:A:B`, `directed: true`.
- `dependents` de A, con vecino C: `C → A`, id `DEPENDS_ON:C:A`, `directed: true`.
- `connections` de A, con vecino D: id `CONNECTED_TO:<uuid menor>:<uuid mayor>`, `directed: false`. El mismo id sea cual sea el extremo consultado.
- Las relaciones recibidas desde los dos extremos se deduplican por id. Un UUID repetido en una respuesta produce un solo nodo.
- Un nodo ya cargado toma el nombre, tipo y estado de la respuesta más reciente y conserva su marca de raíz.

## Dirección

- `DEPENDS_ON` va **del elemento dependiente al requerido** (regla 1 de CLAUDE.md): flecha en el destino, leyenda «Depende de».
- La dirección nunca se invierte para dibujar. El panel lo explica: «A depende de B», con Dependiente y Requerido.
- `CONNECTED_TO` no tiene dirección: sin flechas, línea discontinua, leyenda «Conectado con». El panel usa lenguaje bidireccional («A y B están conectados»).
- El mapa **no calcula impacto**: no recorre relaciones por su cuenta ni trata `CONNECTED_TO` como dependencia. El overlay de impacto solo resalta, por UUID, lo que devuelve el endpoint.

## Expansión progresiva

- Al elegir la raíz (o abrir `/relationships?rootId=<uuid>`) el mapa muestra **solo la raíz**. No se expande nada automáticamente.
- «Explorar relaciones» (en el panel, en la lista textual o en el nodo seleccionado) consulta la vecindad del nodo: dependencias y conexiones **en paralelo** (`Promise.all`).
- **Todo o nada:** si una de las dos consultas falla, o una respuesta no corresponde al elemento pedido (`elementId` distinto, error de tipo `parse`), no se incorpora nada. El mapa conserva lo anterior, el nodo queda marcado con error y se ofrece «Reintentar».
- Una vecindad contiene **todas** las relaciones del nodo. Al incorporarla, se sustituyen las relaciones de ese nodo. Las que ya no existen desaparecen. Los nodos que quedan sin relaciones se retiran si no son la raíz y no se han explorado.
- **Concurrencia:** un nodo no puede expandirse dos veces a la vez (el botón se desactiva con «Consultando…»). Nodos distintos sí pueden expandirse a la vez.
- **Sin reintentos automáticos, sin sondeo y sin actualizaciones optimistas.**
- «Restablecer mapa» vuelve a dejar solo la raíz:
  - **cancela** las consultas de vecindad en curso (`cancelQueries` sobre `['graph']`). La señal de TanStack Query llega al cliente HTTP central, que aborta las dos peticiones `fetch`;
  - descarta cualquier resultado anterior que llegue después (contador de generación);
  - libera los bloqueos por nodo.

  Una expansión posterior del mismo nodo hace su propia petición, en vez de unirse a la abandonada. Al terminar, la petición abandonada no libera el bloqueo de la nueva.

## Caché

- TanStack Query, clave `['graph', 'neighborhood', id]`. `fetchQuery` une las peticiones simultáneas de la misma clave: no hay peticiones duplicadas.
- «Explorar» reutiliza la vecindad en caché (`staleTime: Infinity`), por ejemplo tras «Restablecer mapa».
- «Actualizar relaciones» vuelve a consultar (`staleTime: 0`).
- La caché dura **lo que la sesión del explorador**: se borra al desmontarlo (al salir de la página o al cambiar de raíz). Así, un mapa nuevo no muestra vecindades consultadas antes de cambios hechos en otra pantalla. Las mutaciones de la gestión de relaciones no se modificaron.
- Esa limpieza elimina **solo** las consultas `['graph', 'neighborhood', …]` (`removeQueries({ queryKey: ['graph'] })`). Las de salud, elementos (listados y detalle), la gestión de relaciones y el análisis de impacto (`['impact', id]`) se conservan.

## Distribución

- `breadthfirst` de Cytoscape con `circle: true` y `directed: false`, la raíz como punto de partida, `avoidOverlap`, sin animación.
- Los anillos representan distancia de exploración desde la raíz, no profundidad de dependencia ni de impacto.
- Se ejecuta completa al empezar, en la primera expansión y al pulsar «Reorganizar».
- En las expansiones siguientes, **los nodos existentes no se mueven**. Los nuevos se colocan en arco alrededor del nodo explorado, alejándose de la raíz. Si un nodo cae encima de otro, se aleja por su radio, con un máximo de intentos.

## Controles

- Acercar, Alejar, Ajustar a la vista, Centrar raíz, Reorganizar, Restablecer mapa (solo la raíz).
- Relaciones visibles: casillas «Depende de» y «Conectado con». Son **solo visuales**: ocultan las aristas de ese tipo, no cambian el grafo ni hacen peticiones. El contador indica cuántas quedan ocultas y el panel marca los grupos ocultos.
- Contador: «N elementos · M relaciones cargados».
- Leyenda: tipos de línea, raíz (borde doble), inactivo (borde discontinuo; estado administrativo, no fallo) y relaciones consultadas (fondo).
- Panel de detalle:
  - **nodo:** nombre, tipo, estado, UUID, si es raíz y si sus relaciones están consultadas, pendientes o con error. Acciones Explorar o Actualizar, y Abrir detalle. Lista de sus relaciones cargadas, en texto.
  - **relación:** tipo, elementos implicados y significado.
- «Cambiar elemento raíz» vuelve al selector.
- Desde el detalle de un elemento, «Explorar en mapa» abre `/relationships?rootId=<id>`.
- **Análisis de impacto:** el panel de un nodo ofrece «Analizar impacto». El resultado se resalta en el mapa (`impactId` en la URL) y se detalla en la sección «Análisis de impacto». «Limpiar análisis» lo retira sin tocar el mapa. «Restablecer mapa» también lo limpia. Ver `impact-analysis-ui.md`.

## Accesibilidad

- El lienzo tiene `role="img"` y una descripción con la raíz y los recuentos. Toda la información está también en HTML.
- **Lista textual «Elementos del mapa»:** todos los nodos cargados, con tipo, estado y estado de consulta. Cada uno tiene un botón de selección (`aria-pressed`) y otro de exploración (`aria-label` «Explorar relaciones de «X»»). Funciona con el teclado.
- Las relaciones se leen como texto en el panel («Depende de», «Dependen de este elemento», «Conectado con»), con botones para seleccionar el vecino o la relación.
- **Región viva** (`role="status"`): anuncia los elementos y relaciones nuevos, las relaciones que ya no existen, los errores y el restablecimiento.
- **Foco:** al seleccionar desde el panel, el foco pasa al encabezado del panel. Al seleccionar desde la lista, se queda en la lista. «Explorar», «Actualizar» y «Reintentar» son el mismo botón con distinto texto. Mientras consulta («Consultando…») se marca con `aria-disabled`, no con `disabled`, porque un botón deshabilitado pierde el foco (regla de corrección del foco de HTML). Así no se desmonta, conserva el foco e ignora los clics hasta terminar.
- Nada depende solo del color: la etiqueta del nodo incluye el tipo, el estado y «Raíz», y los tipos de relación se distinguen por línea y flecha. Con el overlay de impacto, la etiqueta añade la clasificación («Elemento analizado», «Impacto directo · Nivel 1»…) y la forma y el borde cambian (ver `impact-analysis-ui.md`).

## Consistencia

- El mapa se construye con **consultas independientes por elemento**, en momentos distintos. **No es una fotografía simultánea** de la infraestructura: si otro usuario cambia relaciones mientras se explora, partes del mapa pueden quedar desactualizadas.
- La interfaz lo indica bajo el lienzo. «Actualizar relaciones» vuelve a consultar un elemento.
- No hay instantánea global ni actualización periódica.

## Rendimiento: grafos sintéticos

`GraphSynthetic.test.jsx` genera grafos de 25, 50, 100 y 200 elementos (solo en pruebas). Comprueba que:

- se incorporan todos los vecinos, en el lienzo y en la lista textual;
- **no hay ningún límite oculto:** la V1 no aplica límite visual, así que no hay nada sin mostrar;
- expandir no mueve los nodos ya colocados.

Tiempos medidos en jsdom con Cytoscape **headless** (sin dibujo). Una ejecución, en una máquina de desarrollo:

| Elementos | Expansión de la raíz (estrella) | 10 expansiones sucesivas | «Reorganizar» |
|---|---|---|---|
| 25 | 148 ms | 623 ms | 46 ms |
| 50 | 123 ms | 777 ms | 61 ms |
| 100 | 157 ms | 853 ms | 82 ms |
| 200 | 208 ms | 1078 ms | 90 ms |

Los tiempos incluyen React, la simulación de eventos y el backend simulado, pero **no el dibujo en canvas**. **No indican rendimiento de producción.** Se obtienen con `GRAPH_BENCH_OUT=<archivo> npx vitest run src/features/graph/GraphSynthetic.test.jsx`.

Además se hizo una comprobación manual en un navegador (Edge headless, build de producción, API simulada fuera del proyecto, 40 elementos):

- el canvas se dibuja;
- la expansión funciona;
- sin errores en consola.

## Limitaciones

- Sin límite visual: un elemento con cientos de vecinos los muestra todos en una sola expansión. La legibilidad con muchos nodos no se ha evaluado en navegador más allá de 40 elementos.
- La colocación local evita solapes de forma aproximada. Tras muchas expansiones, «Reorganizar» redistribuye todo, moviendo los nodos.
- Sin búsqueda dentro del mapa, sin exportar imagen y sin guardar el mapa. Restablecer y cambiar de raíz descartan lo explorado.
- Las vecindades pueden quedar desactualizadas durante la sesión (ver «Consistencia»).
- jsdom no tiene canvas: las pruebas usan Cytoscape real en modo headless (modelo, estilos, eventos y distribución) y no comprueban el dibujo. Tras una carga diferida, el efecto que crea la instancia puede ejecutarse después de mostrar el contenedor: las pruebas esperan a la instancia viva (`mapReady`), no solo al `<div>`.
- El overlay de impacto no dibuja los afectados que no están cargados: se listan aparte (ver `impact-analysis-ui.md`).

## Pruebas

| Archivo | Cubre |
|---|---|
| `graphModel.test.js` | Dirección de `dependsOn` y `dependents`, conexiones sin dirección con id canónico, vecino en varias listas, UUID repetido, nombres repetidos, solo campos del contrato, inactivos, normalización, relaciones desde ambos extremos, varias expansiones, actualización con relaciones eliminadas y poda, raíz y nodos explorados conservados, inmutabilidad, restablecer, `relationsOf`, `sortedNodes`. |
| `GraphExplorer.test.jsx` | Vecindad en paralelo y todo o nada; respuesta de otro elemento. Selector: parámetros sin filtro de estado, activos e inactivos, UUID, búsqueda, paginación, sin resultados, error y reintento, inventario vacío, URL tras elegir. `rootId`: válido, inexistente, mal formado. Expansión: sin vecinos, salientes y conexiones con estilos, entrantes, varios nodos y dedupe, caché y «Actualizar», caché limitada a la sesión, concurrencia, fallo parcial y reintento, respuesta tras restablecer. Interfaz: selección desde la lista y desde el mapa, panel de nodo y de relación, filtros sin peticiones, controles, posiciones estables, «Abrir detalle», «Explorar en mapa», teclado y región viva, lista textual, destrucción de la instancia. |
| `useGraphExplorer.test.jsx` | Concurrencia y restablecimiento a nivel del hook, con cada petición retenida en una promesa controlada (sin temporizadores):<br>• **A:** restablecer durante una expansión; las respuestas antiguas no devuelven nodos ni relaciones.<br>• **A bis:** restablecer justo cuando la consulta ya terminó y aún no se incorporó.<br>• **B:** nueva expansión del mismo nodo tras restablecer; la primera no libera el bloqueo de la segunda, una tercera se ignora sin peticiones y la segunda da el resultado correcto.<br>• **C:** dos nodos distintos a la vez, con llegada en orden inverso. |
| `GraphLifecycle.test.jsx` | Cytoscape:<br>• una instancia por montaje;<br>• `destroy()` una vez y sin oyentes al desmontar;<br>• desmontaje y remontaje, cambio de raíz y desmontaje de la aplicación;<br>• React StrictMode: dos montajes, una instancia viva y el mapa operativo.<br><br>Caché: al desmontar desaparecen solo las consultas `['graph', …]`; salud, listado y detalle de elementos y relaciones se conservan (los mismos objetos). |
| `GraphSynthetic.test.jsx` | Grafos sintéticos de 25, 50, 100 y 200 elementos (ver «Rendimiento»). |
| `GraphImpact.test.jsx` | Overlay de impacto, URL (`rootId`, `impactId`) y convivencia con expansiones, restablecer, desmontaje y StrictMode (ver `impact-analysis-ui.md`). |

Los mocks están **solo en las pruebas**: `fetch` simulado (`test/utils.jsx`) y `vi.mock('cytoscape')`, que crea la instancia real en modo headless. `renderApp(path, { strict: true })` monta la aplicación en StrictMode.

Cada protección se comprobó revirtiéndola: la prueba correspondiente falla sin ella. Son el bloqueo por nodo, el control de generación al aplicar y al liberar el bloqueo, la cancelación al restablecer, `removeAllListeners`, `destroy` y la limpieza acotada de la caché.
