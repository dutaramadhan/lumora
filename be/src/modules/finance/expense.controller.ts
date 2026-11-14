import express from 'express';
import type { Pool } from 'pg';
import { authSuccess } from '../auth/auth.controller.js';
import { requireRoles } from '../auth/auth.middleware.js';
import { AuthError } from '../auth/auth.types.js';
import { object } from '../catalog/business-config.validation.js';
import { commandKey, fingerprint } from '../payments/manual.validation.js';
import { text } from '../operations/fulfillment.validation.js';
import { category, expenseInput } from './expense.validation.js';
import { createExpenseRepository } from './expense.repository.js';
import { rentalPeriod } from '../../shared/rental-period.js';

export async function createExpenseRouter(pool: Pool) {
  const repo = await createExpenseRepository(pool);
  const router = express.Router(),
    roles = requireRoles('ADMIN', 'OWNER');
  router.get('/expenses', roles, async (req, res) => {
    const q = object(req.query, ['category', 'start', 'end', 'after']);
    const period =
      q.start !== undefined || q.end !== undefined
        ? rentalPeriod(q.start, q.end)
        : null;
    const filter = {
      category: q.category === undefined ? null : category(q.category),
      start: period?.start ?? null,
      end: period?.end ?? null,
    };

    const after = q.after === undefined ? null : text(q.after, 1000);
    const data = await repo.list(req.admin!, filter, after);
    authSuccess(res, data);
  });
  router.post('/expenses', roles, async (req, res) => {
    if (!req.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    const input = expenseInput(req.body),
      digest = fingerprint(input),
      key = fingerprint(commandKey(req.get('Idempotency-Key')));
    const data = await repo.create(req.admin!, input, key, digest);
    authSuccess(res.status(201), data);
  });
  return router;
}
