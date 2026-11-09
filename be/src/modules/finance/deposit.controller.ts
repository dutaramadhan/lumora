import express from 'express';
import { authSuccess } from '../auth/auth.controller.js';
import { requireRoles } from '../auth/auth.middleware.js';
import { AuthError } from '../auth/auth.types.js';
import type { DepositService } from './deposit.service.js';
export function createDepositRouter(service: DepositService) {
  const router = express.Router();
  router.use(requireRoles('ADMIN', 'OWNER'));
  router.get('/reservations/:id/deposits', async (req, res) =>
    authSuccess(
      res,
      await service.read(req.admin!, String(req.params.id), req.query),
    ),
  );
  for (const [path, method] of [
    ['collect', 'collect'],
    ['settle', 'settle'],
    ['damage-receipts', 'damageReceipt'],
  ] as const)
    router.post(`/reservations/:id/deposits/${path}`, async (req, res) => {
      if (!req.is('application/json'))
        throw new AuthError(400, 'INVALID_REQUEST');
      authSuccess(
        res,
        await service[method](
          req.admin!,
          String(req.params.id),
          req.body as unknown,
          req.get('Idempotency-Key'),
        ),
      );
    });
  return router;
}
