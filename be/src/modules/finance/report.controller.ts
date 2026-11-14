import express from 'express';
import type { Pool } from 'pg';
import { authSuccess } from '../auth/auth.controller.js';
import { requireRoles } from '../auth/auth.middleware.js';
import { object } from '../catalog/business-config.validation.js';
import { text } from '../payments/manual.validation.js';
import { rentalPeriod } from '../../shared/rental-period.js';
import {
  decodeCursor,
  encodeCursor,
} from '../reservations/operational.validation.js';
import { createReportRepository } from './report.repository.js';

export function createReportRouter(pool: Pool) {
  const router = express.Router(),
    owner = requireRoles('OWNER'),
    repo = createReportRepository(pool);
  router.get('/reports/cash-summary', owner, async (req, res) => {
    const q = object(req.query, ['start', 'end']);
    const { start, end } = rentalPeriod(q.start, q.end);
    authSuccess(res, await repo.summary(req.admin!, start, end));
  });
  router.get('/reports/outstanding', owner, async (req, res) => {
    const q = object(req.query, ['after']);
    const scope = 'reports-outstanding';
    const rows = await repo.outstanding(
      req.admin!,
      decodeCursor(q.after === undefined ? null : text(q.after, 1000), scope),
    );
    authSuccess(res, {
      currency: 'IDR',
      items: rows.slice(0, 25).map((row) => ({
        id: row.id,
        code: row.code,
        status: row.status,
        rental_outstanding: row.rental_outstanding,
        damage_outstanding: row.damage_outstanding,
        deposit_held: row.deposit_held,
        unresolved_received_funds: row.unresolved_received_funds,
        pending_attempts: row.pending_attempts,
        review_attempts: row.review_attempts,
      })),
      next_cursor: rows.length > 25 ? encodeCursor(rows[24]!, scope) : null,
    });
  });
  return router;
}
