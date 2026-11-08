import express from 'express';
import type { Pool } from 'pg';
import { authSuccess } from '../auth/auth.controller.js';
import { requireRoles } from '../auth/auth.middleware.js';
import { AuthError } from '../auth/auth.types.js';
import { uuid } from '../catalog/business-config.validation.js';
import {
  createLedgerRepository,
  paymentStatuses,
} from './ledger.repository.js';

export function createLedgerRouter(pool: Pool) {
  const repository = createLedgerRepository(pool),
    router = express.Router();
  router.use(requireRoles('ADMIN', 'OWNER'), (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  const value = (v: unknown) => {
    if (v === undefined) return null;
    if (typeof v !== 'string' || !v || v.length > 500)
      throw new AuthError(400, 'INVALID_REQUEST');
    return v;
  };
  const code = (v: string) => {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(v))
      throw new AuthError(400, 'INVALID_REQUEST');
    return v;
  };
  router.get('/payments', async (req, res) => {
    if (
      Object.keys(req.query).some(
        (k) => !['source', 'status', 'booking_code', 'after'].includes(k),
      )
    )
      throw new AuthError(400, 'INVALID_REQUEST');
    const source = value(req.query.source),
      status = value(req.query.status),
      booking = value(req.query.booking_code);
    if (
      (source && !['MANUAL', 'MIDTRANS'].includes(source)) ||
      (status &&
        !paymentStatuses.includes(status as (typeof paymentStatuses)[number]))
    )
      throw new AuthError(400, 'INVALID_REQUEST');
    authSuccess(
      res,
      await repository.list(req.admin!, {
        source,
        status,
        code: booking ? code(booking) : null,
        after: value(req.query.after),
      }),
    );
  });
  router.get('/payment-bookings/:code', async (req, res) =>
    authSuccess(
      res,
      await repository.booking(req.admin!, code(String(req.params.code))),
    ),
  );
  router.get('/payments/:id', async (req, res) => {
    if (
      Object.keys(req.query).some(
        (k) => !['events_after', 'refunds_after'].includes(k),
      )
    )
      throw new AuthError(400, 'INVALID_REQUEST');
    authSuccess(
      res,
      await repository.detail(
        req.admin!,
        uuid(req.params.id).toLowerCase(),
        value(req.query.events_after),
        value(req.query.refunds_after),
      ),
    );
  });
  return router;
}
