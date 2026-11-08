import express from 'express';
import { AuthError } from '../auth/auth.types.js';
import type { createNotificationService } from './notification.service.js';

export function createMidtransNotificationRouter(
  service: ReturnType<typeof createNotificationService>,
) {
  const router = express.Router();
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  router.post(
    '/midtrans',
    (request, _response, next) => {
      if (
        !request.is('application/json') ||
        (request.headers['content-encoding'] &&
          request.headers['content-encoding'] !== 'identity')
      )
        throw new AuthError(400, 'INVALID_NOTIFICATION');
      next();
    },
    express.json({ limit: '16kb', strict: true, inflate: false }),
    async (request, response) => {
      await service.handle(request.body);
      response.json({ received: true });
    },
  );
  return router;
}
