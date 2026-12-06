import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import { getDatabaseName, getDriver } from './config/neo4j.js';
import { writeQueue } from './infrastructure/write-queue.js';
import healthRoutes from './routes/health.routes.js';
import { createElementsRouter } from './routes/elements.routes.js';
import { createRelationshipsRouter } from './routes/relationships.routes.js';
import { createElementService } from './services/element.service.js';
import { createRelationshipService } from './services/relationship.service.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';

// Servicios construidos con el driver compartido y la MISMA cola global de
// escritura: las escrituras de elementos y de relaciones se serializan juntas.
const openSession = () => getDriver().session({ database: getDatabaseName() });
const elementService = createElementService({ openSession, writeQueue });
const relationshipService = createRelationshipService({ openSession, writeQueue });

const app = express();

app.disable('x-powered-by');
app.use(helmet());
app.use(cors({ origin: env.frontendOrigin }));
app.use(express.json({ limit: '100kb' }));

app.use('/api/health', healthRoutes);
app.use('/api/elements', createElementsRouter(elementService));
app.use('/api/elements', createRelationshipsRouter(relationshipService));

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
