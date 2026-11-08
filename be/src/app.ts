import express, { type Router } from 'express';
import { authErrorHandler } from './modules/auth/auth.controller.js';
import { healthController } from './modules/health/health.controller.js';
import type { HealthService } from './modules/health/health.service.js';

// No listener, environment reads or provider connections at import time.
export function createApp(
  health: HealthService,
  adminRouter?: Router,
  publicCatalog?: Router,
  publicMedia?: Router,
  availability?: Router,
  checkout?: Router,
  booking?: Router,
  webhooks?: Router,
  payments?: Router,
) {
  const app = express();
  app.disable('x-powered-by');
  const api = express.Router();
  api.get('/health', healthController(health));
  if (publicCatalog) api.use('/products', publicCatalog);
  if (publicMedia) api.use('/media', publicMedia);
  if (availability) api.use('/availability', availability);
  if (checkout) api.use('/reservations', checkout);
  if (booking) api.use('/booking', booking);
  if (webhooks) api.use('/webhooks', webhooks);
  if (payments) api.use('/payments', payments);
  if (adminRouter) api.use('/admin', adminRouter);
  app.use('/api', api);
  app.use(authErrorHandler);
  app.use((_request, response) => {
    response.status(404).json({ error: { code: 'NOT_FOUND' } });
  });
  return app;
}
