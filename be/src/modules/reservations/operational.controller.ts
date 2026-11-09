import express from 'express';
import { authSuccess } from '../auth/auth.controller.js';
import { requireRoles } from '../auth/auth.middleware.js';
import type { OperationalService } from './operational.service.js';

export function createOperationalRouter(service: OperationalService) {
  const router = express.Router();
  router.use(requireRoles('ADMIN', 'OWNER'));
  router.get('/reservations', async (req, res) =>
    authSuccess(res, await service.list(req.admin!, req.query)),
  );
  router.get('/reservations/:id', async (req, res) =>
    authSuccess(
      res,
      await service.detail(req.admin!, String(req.params.id), req.query),
    ),
  );
  router.get('/calendar', async (req, res) =>
    authSuccess(res, await service.calendar(req.admin!, req.query)),
  );
  router.get('/dashboard', async (req, res) =>
    authSuccess(res, await service.dashboard(req.admin!, req.query)),
  );
  return router;
}
