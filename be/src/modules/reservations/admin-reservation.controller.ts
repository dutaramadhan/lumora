import express from 'express';
import { authSuccess } from '../auth/auth.controller.js';
import { requireRoles } from '../auth/auth.middleware.js';
import { AuthError } from '../auth/auth.types.js';
import type { AdminReservationService } from './admin-reservation.service.js';

export function createAdminReservationRouter(service: AdminReservationService) {
  const router = express.Router();
  router.use('/reservations', requireRoles('ADMIN', 'OWNER'));
  router.post('/reservations', async (req, res) => {
    if (!req.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    const result = await service.create(
      req.admin!,
      req.body as unknown,
      req.get('Idempotency-Key'),
    );
    res.status(result.replayed ? 200 : 201);
    authSuccess(res, result.receipt);
  });
  for (const action of [
    'reschedule',
    'cancel',
    'approve-without-payment',
  ] as const)
    router.post(`/reservations/:id/${action}`, async (req, res) => {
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
    });
  return router;
}
