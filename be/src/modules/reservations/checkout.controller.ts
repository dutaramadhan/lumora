import express from 'express';
import type { AuthConfig } from '../auth/auth.config.js';
import { checkOrigin } from '../auth/auth.middleware.js';
import { authSuccess } from '../auth/auth.controller.js';
import { AuthError } from '../auth/auth.types.js';
import type { CheckoutService } from './checkout.service.js';
export function createCheckoutRouter(
  service: CheckoutService,
  config: AuthConfig,
) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.post(
    '/checkout',
    express.json({ limit: '16kb' }),
    async (req, res) => {
      checkOrigin(req, config);
      if (!req.is('application/json'))
        throw new AuthError(400, 'INVALID_REQUEST');
      const result = await service.checkout(
        req.body as unknown,
        req.get('Idempotency-Key'),
      );
      res.set('X-Server-Time', result.server_time);
      authSuccess(res.status(result.replayed ? 200 : 201), result.receipt);
    },
  );
  return router;
}
