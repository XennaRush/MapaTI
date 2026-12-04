# MapaTI

**Sistema Web de Modelado de Infraestructura Tecnológica y Análisis de Impacto de Incidentes.**

> **Estado:** etapa inicial. Hasta ahora solo existen el repositorio y la estructura de carpetas. Todavía no hay código, dependencias instaladas ni conexión a base de datos.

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
├── backend/               # API Node.js + Express (pendiente)
├── docs/
│   ├── arquitectura/      # Decisiones y diagramas de arquitectura
│   ├── modelo-datos/      # Modelo de grafo: nodos, relaciones y reglas
│   └── pruebas/           # Planes y evidencias de pruebas
├── .gitignore
├── .gitattributes
├── README.md
└── CLAUDE.md              # Reglas de trabajo para el agente de implementación
```

## Estado actual del desarrollo

| Etapa | Estado |
|---|---|
| Preparación del repositorio y estructura | Completada |
| Backend (Express + Neo4j) | Pendiente |
| Frontend (React + Vite) | Pendiente |
| Análisis de impacto | Pendiente |
