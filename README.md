# MapaTI

**Sistema Web de Modelado de Infraestructura Tecnológica y Análisis de Impacto de Incidentes.**

> **Estado:** backend en desarrollo. La API REST (Node.js + Express sobre Neo4j AuraDB) ya gestiona elementos, relaciones, incidentes y técnicos, con pruebas automatizadas. El análisis de impacto está implementado y validado contra AuraDB. El frontend está pendiente.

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
├── frontend/              # Aplicación React + Vite (pendiente)
├── backend/               # API Node.js + Express
├── docs/
│   ├── arquitectura/      # Decisiones y diagramas de arquitectura
│   ├── modelo-datos/      # Modelo de grafo: nodos, relaciones y reglas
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
| Backend (Express + Neo4j) | En desarrollo (detalle abajo) |
| Frontend (React + Vite) | Pendiente |
| Análisis de impacto | Implementado (backend) |

Implementado en el backend:

- API REST con Node.js + Express y persistencia en Neo4j AuraDB.
- Gestión de `Element`: alta, consulta, listado, edición y ciclo de vida.
- Gestión de relaciones `DEPENDS_ON` (sin ciclos) y `CONNECTED_TO`.
- Gestión de `Incident`: registro sobre un elemento (`OCCURRED_ON`), consulta, listado, transiciones de estado y asignación de técnico (`ASSIGNED_TO`).
- Gestión de `Technician`: registro, consulta, listado, desactivación y reactivación.
- Análisis de impacto (`GET /api/elements/:id/impact`): dependientes activos de un elemento por `DEPENDS_ON`, hasta 10 niveles, con detección de truncamiento. Validado contra AuraDB.
- Validación de entradas, errores HTTP uniformes y cola global de escritura.
- Pruebas automatizadas (`npm test` en `backend/`).

Documentación de cada API en `docs/arquitectura/`.
