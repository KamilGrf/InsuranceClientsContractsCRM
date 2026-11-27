import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { config } from './config.js';
import { HttpError } from './lib/errors.js';
import { authenticate } from './middleware/auth.js';
import { authRouter } from './routes/auth.js';
import { clientsRouter } from './routes/clients.js';
import { contractsRouter, paymentsRouter } from './routes/contracts.js';
import { inquiriesRouter } from './routes/inquiries.js';
import { auditRouter, typesRouter } from './routes/misc.js';
import { notificationsRouter } from './routes/notifications.js';
import { reportsRouter } from './routes/reports.js';
import { usersRouter } from './routes/users.js';
import { openapi } from './openapi.js';

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  // Swagger UI needs inline scripts, so it is mounted before the strict CSP of helmet.
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openapi));
  app.use(helmet());
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => res.json({ status: 'ok', env: config.env }));
  app.use('/api/auth', authRouter);

  const api = express.Router();
  api.use(authenticate);
  api.use('/users', usersRouter);
  api.use('/insurance-types', typesRouter);
  api.use('/clients', clientsRouter);
  api.use('/contracts', contractsRouter);
  api.use('/payments', paymentsRouter);
  api.use('/inquiries', inquiriesRouter);
  api.use('/notifications', notificationsRouter);
  api.use('/reports', reportsRouter);
  api.use('/audit', auditRouter);
  app.use('/api', api);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Маршрут не найден' }));

  app.use(express.static(publicDir));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, details: err.details });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Некорректный JSON' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Слишком большой запрос' });
    console.error(err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  });
  return app;
}
