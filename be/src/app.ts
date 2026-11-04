import express from 'express';
import { healthController } from './modules/health/health.controller.js';
import type { HealthService } from './modules/health/health.service.js';

// No listener, environment reads or provider connections at import time.
export function createApp(health: HealthService) {
  const app = express();
  app.disable('x-powered-by');
  const api = express.Router();
  api.get('/health', healthController(health));
  app.use('/api', api);
  // No business routes are implemented by this foundation issue.
  app.use((_request, response) => {
    response.status(404).json({ error: { code: 'NOT_FOUND' } });
  });
  return app;
}
