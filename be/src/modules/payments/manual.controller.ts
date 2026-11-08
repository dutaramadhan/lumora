import express from 'express';
import { authSuccess } from '../auth/auth.controller.js';
import { AuthError } from '../auth/auth.types.js';
import { requireRoles } from '../auth/auth.middleware.js';
import type { createManualFinanceService } from './manual.service.js';

export function createManualFinanceRouter(
  service: Awaited<ReturnType<typeof createManualFinanceService>>,
) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  router.post(
    '/reservations/:id/manual-payments',
    requireRoles('ADMIN', 'OWNER'),
    async (req, res) => {
      if (!req.is('application/json'))
        throw new AuthError(400, 'INVALID_REQUEST');
      const result = await service.receipt(
        req.admin!,
        String(req.params.id),
        req.body,
        req.get('Idempotency-Key'),
      );
      authSuccess(res.status(result.replayed ? 200 : 201), result);
    },
  );
  router.post(
    '/payments/:paymentId/refunds',
    requireRoles('OWNER'),
    async (req, res) => {
      if (!req.is('application/json'))
        throw new AuthError(400, 'INVALID_REQUEST');
      const result = await service.request(
        req.admin!,
        String(req.params.paymentId),
        req.body,
        req.get('Idempotency-Key'),
      );
      authSuccess(res.status(result.replayed ? 200 : 201), result);
    },
  );
  for (const action of ['verify', 'cancel'] as const)
    router.post(
      `/payments/:paymentId/refunds/:refundId/${action}`,
      requireRoles('OWNER'),
      async (req, res) => {
        if (!req.is('application/json'))
          throw new AuthError(400, 'INVALID_REQUEST');
        authSuccess(
          res,
          await service[action](
            req.admin!,
            String(req.params.paymentId),
            String(req.params.refundId),
            req.body,
            req.get('Idempotency-Key'),
          ),
        );
      },
    );
  return router;
}
