import express from 'express';
import { authSuccess } from '../auth/auth.controller.js';
import { requireRoles } from '../auth/auth.middleware.js';
import { AuthError } from '../auth/auth.types.js';
import { object, uuid } from '../catalog/business-config.validation.js';
import { commandKey } from '../payments/manual.validation.js';
import type { createReturnsRepository } from './returns.repository.js';
import { returnActions, returnCommand } from './returns.validation.js';

function pageNumber(value: unknown, fallback: number, max: number) {
  if (value === undefined) return fallback;
  if (
    typeof value !== 'string' ||
    !/^[1-9][0-9]{0,6}$/.test(value) ||
    Number(value) > max
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return Number(value);
}
export function createReturnsRouter(
  repo: Awaited<ReturnType<typeof createReturnsRepository>>,
) {
  const router = express.Router();
  const operators = requireRoles('ADMIN', 'OWNER');
  router.get('/returns', operators, async (req, res) => {
    const q = object(req.query, ['page', 'page_size']);
    authSuccess(
      res,
      await repo.list(
        req.admin!,
        pageNumber(q.page, 1, 1000000),
        pageNumber(q.page_size, 20, 100),
      ),
    );
  });
  router.get('/reservations/:id/returns', operators, async (req, res) => {
    object(req.query, []);
    authSuccess(
      res,
      await repo.read(req.admin!, uuid(req.params.id).toLowerCase()),
    );
  });
  router.post(
    '/reservations/:id/returns/complete',
    operators,
    async (req, res) => {
      if (!req.is('application/json'))
        throw new AuthError(400, 'INVALID_REQUEST');
      authSuccess(
        res,
        await repo.command(
          req.admin!,
          uuid(req.params.id).toLowerCase(),
          null,
          returnCommand('complete', req.body),
          commandKey(req.get('Idempotency-Key')),
        ),
      );
    },
  );
  for (const action of returnActions)
    router.post(
      '/reservations/:id/returns/:assignment/' + action,
      operators,
      async (req, res) => {
        if (!req.is('application/json'))
          throw new AuthError(400, 'INVALID_REQUEST');
        authSuccess(
          res,
          await repo.command(
            req.admin!,
            uuid(req.params.id).toLowerCase(),
            uuid(req.params.assignment).toLowerCase(),
            returnCommand(action, req.body),
            commandKey(req.get('Idempotency-Key')),
          ),
        );
      },
    );
  return router;
}
