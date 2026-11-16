import express from 'express';
import { authSuccess } from '../auth/auth.controller.js';
import { requireRoles } from '../auth/auth.middleware.js';
import { AuthError } from '../auth/auth.types.js';
import type { FulfillmentService } from './fulfillment.service.js';
export function createFulfillmentRouter(service: FulfillmentService) {
  const router = express.Router();
  router.use(requireRoles('ADMIN', 'OWNER'));
  router.get('/deliveries', async (req, res) =>
    authSuccess(res, await service.list(req.admin!, req.query)),
  );
  router.get('/reservations/:id/fulfillment', async (req, res) =>
    authSuccess(
      res,
      await service.read(req.admin!, String(req.params.id), req.query),
    ),
  );
  const parseHandover = express.json({ limit: '1mb' });
  for (const action of ['prepare', 'ready', 'handover'] as const)
    router.post(
      `/reservations/:id/${action}`,
      action === 'handover' ? [parseHandover] : [],
      async (req: express.Request, res: express.Response) => {
        if (!req.is('application/json'))
          throw new AuthError(400, 'INVALID_REQUEST');
        authSuccess(
          res,
          await service.command(
            req.admin!,
            String(req.params.id),
            action,
            req.body as unknown,
            req.get('Idempotency-Key'),
          ),
        );
      },
    );
  return router;
}
