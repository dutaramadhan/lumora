import express from 'express';
import { authSuccess } from '../auth/auth.controller.js';
import { requireRoles } from '../auth/auth.middleware.js';
import { AuthError } from '../auth/auth.types.js';
import type { createReviewService } from './review.service.js';

export function createReviewRouter(
  service: Awaited<ReturnType<typeof createReviewService>>,
) {
  const router = express.Router();
  router.use(
    '/payment-review-cases',
    requireRoles('OWNER'),
    (_req, res, next) => {
      res.set('Cache-Control', 'private, no-store');
      next();
    },
  );
  router.get('/payment-review-cases', async (req, res) => {
    if (Object.keys(req.query).some((key) => key !== 'after'))
      throw new AuthError(400, 'INVALID_REQUEST');
    authSuccess(res, await service.list(req.admin!, req.query.after));
  });
  router.get('/payment-review-cases/:id', async (req, res) =>
    authSuccess(res, await service.detail(req.admin!, req.params.id)),
  );
  router.post('/payment-review-cases/:id/resolve', async (req, res) => {
    if (!req.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    const result = await service.resolve(
      req.admin!,
      req.params.id,
      req.body,
      req.get('Idempotency-Key'),
    );
    authSuccess(res.status(result.replayed ? 200 : 201), result);
  });
  return router;
}
