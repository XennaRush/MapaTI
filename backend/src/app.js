import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import { getDatabaseName, getDriver } from './config/neo4j.js';
import { writeQueue } from './infrastructure/write-queue.js';
import healthRoutes from './routes/health.routes.js';
import { createDashboardRouter } from './routes/dashboard.routes.js';
import { createElementsRouter } from './routes/elements.routes.js';
import { createImpactRouter } from './routes/impact.routes.js';
import { createElementIncidentsRouter, createIncidentsRouter } from './routes/incidents.routes.js';
import { createRelationshipsRouter } from './routes/relationships.routes.js';
import { createTechniciansRouter } from './routes/technicians.routes.js';
import { createDashboardService } from './services/dashboard.service.js';
import { createElementService } from './services/element.service.js';
import { createImpactService } from './services/impact.service.js';
import { createIncidentService } from './services/incident.service.js';
import { createRelationshipService } from './services/relationship.service.js';
import { createTechnicianService } from './services/technician.service.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';

// Servicios construidos con el driver compartido y la MISMA cola global de
// escritura: las escrituras de elementos, relaciones, incidentes y técnicos se
// serializan juntas.
const openSession = () => getDriver().session({ database: getDatabaseName() });
const elementService = createElementService({ openSession, writeQueue });
const relationshipService = createRelationshipService({ openSession, writeQueue });
const incidentService = createIncidentService({ openSession, writeQueue });
const technicianService = createTechnicianService({ openSession, writeQueue });
// El análisis de impacto es una lectura (modelo v0.3, 7.8): no recibe la cola de escritura.
const impactService = createImpactService({ openSession });
// El panel operativo también es solo lectura: sin cola de escritura.
const dashboardService = createDashboardService({ openSession });

const app = express();

app.disable('x-powered-by');
app.use(helmet());
app.use(cors({ origin: env.frontendOrigin }));
app.use(express.json({ limit: '100kb' }));

app.use('/api/health', healthRoutes);
app.use('/api/elements', createElementsRouter(elementService));
app.use('/api/elements', createRelationshipsRouter(relationshipService));
app.use('/api/elements', createElementIncidentsRouter(incidentService));
app.use('/api/elements', createImpactRouter(impactService));
app.use('/api/incidents', createIncidentsRouter(incidentService));
app.use('/api/technicians', createTechniciansRouter(technicianService));
app.use('/api/dashboard', createDashboardRouter(dashboardService));

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
