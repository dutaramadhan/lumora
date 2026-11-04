import type { RequestHandler } from 'express';
import type { HealthService } from './health.service.js';

export function healthController(health: HealthService): RequestHandler {
  return async (_request, response) => {
    const ready = await health.checkReadiness();
    response.set('Cache-Control', 'no-store');
    response.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'not_ready',
    });
  };
}
