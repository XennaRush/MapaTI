# CLAUDE.md: reglas de trabajo de MapaTI

## Proyecto

MapaTI: Sistema Web de Modelado de Infraestructura Tecnológica y Análisis de Impacto de Incidentes.

## Roles

- **ChatGPT** coordina la arquitectura, las decisiones técnicas y la revisión general.
- **Claude Code** es el agente de implementación y apoyo técnico. Ejecuta las tareas de cada etapa según las instrucciones recibidas y no inventa funcionalidades.

## Tecnologías previstas

- JavaScript
- React + Vite
- Node.js + Express
- Neo4j AuraDB
- Neo4j JavaScript Driver
- Cypher

## Modelo de datos inicial

### Nodos

- `Element`
- `Incident`
- `Technician`

### Relaciones

- `DEPENDS_ON`
- `CONNECTED_TO`
- `OCCURRED_ON`
- `ASSIGNED_TO`

## Reglas importantes

1. `DEPENDS_ON` siempre se dirige desde el elemento dependiente hacia el elemento requerido.
2. El análisis de impacto debe recorrer `DEPENDS_ON` en sentido inverso.
3. `CONNECTED_TO` representa conectividad, no necesariamente dependencia funcional.
4. No se deben considerar automáticamente las conexiones `CONNECTED_TO` para calcular impacto.
5. No se deben permitir ciclos en las dependencias.
6. Las credenciales de Neo4j nunca deben exponerse en el frontend.
7. Las consultas a Neo4j deben utilizar parámetros cuando corresponda.
8. No se deben introducir tecnologías o dependencias nuevas sin justificar su necesidad.
9. No modificar decisiones arquitectónicas sin autorización.
10. No considerar terminada una funcionalidad hasta que haya sido probada.

## Forma de trabajo

- El proyecto avanza por etapas. No se continúa con la siguiente etapa sin nuevas instrucciones.
- Ante cualquier problema, se detiene el trabajo y se explica antes de aplicar cambios adicionales.
- No se crean commits ni se configuran repositorios remotos salvo que se indique expresamente.
- No se modifica la configuración global de Git del usuario.
