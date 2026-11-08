import express from 'express';
import type { AuthConfig } from '../auth/auth.config.js';
import type { AuthService } from '../auth/auth.service.js';
import type { BookingService } from '../reservations/booking.service.js';
import { authSuccess } from '../auth/auth.controller.js';
import { AuthError } from '../auth/auth.types.js';
import {
  authenticateAdmin,
  protectAdminMutation,
} from '../auth/auth.middleware.js';
import {
  authenticateBooking,
  protectBookingMutation,
} from '../reservations/booking.middleware.js';
import type { createFinalService } from './final.service.js';

export function createFinalRouter(
  service: Awaited<ReturnType<typeof createFinalService>> | undefined,
  auth: AuthService,
  booking: BookingService,
  config: AuthConfig,
) {
  const router = express.Router();
  const adminAuth = authenticateAdmin(auth),
    customerAuth = authenticateBooking(booking),
    adminCsrf = protectAdminMutation(config),
    customerCsrf = protectBookingMutation(config);
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    res.vary('Cookie');
    next();
  });
  router.post(
    '/:reservationId/final',
    express.json({ limit: '4kb' }),
    (req, res, next) =>
      (req.headers.cookie ?? '')
        .split(';')
        .some((c) => c.trim().startsWith('lumora_admin='))
        ? adminAuth(req, res, next)
        : customerAuth(req, res, next),
    (req, res, next) =>
      req.admin ? adminCsrf(req, res, next) : customerCsrf(req, res, next),
    async (req, res) => {
      if (!req.is('application/json'))
        throw new AuthError(400, 'INVALID_REQUEST');
      if (!service) throw new AuthError(503, 'FINAL_PAYMENT_NOT_READY');
      const actor = req.admin
        ? { kind: 'ADMIN' as const, session: req.admin }
        : { kind: 'CUSTOMER' as const, session: req.booking! };
      const result = await service.create(
        actor,
        String(req.params.reservationId),
        req.body,
        req.get('Idempotency-Key'),
      );
      authSuccess(res.status(result.replayed ? 200 : 201), result.payment);
    },
  );
  return router;
}
