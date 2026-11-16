import express from 'express';
import { randomUUID } from 'node:crypto';
import { authSuccess } from '../auth/auth.controller.js';
import { AuthError } from '../auth/auth.types.js';
import { requireRoles } from '../auth/auth.middleware.js';
import type { InventoryService } from './inventory.service.js';
export function createInventoryRouter(service: InventoryService) {
  const router = express.Router();
  router.use(requireRoles('ADMIN', 'OWNER'));
  router.post('/', async (req, res) => {
    if (!req.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    const result = await service.create(
      req.admin!,
      req.body,
      req.get('Idempotency-Key'),
    );
    authSuccess(res.status(result.replayed ? 200 : 201), result.data);
  });
  router.get('/', async (req, res) => {
    const result = await service.list(req.admin!, req.query);
    res.json({
      data: result.data,
      meta: { request_id: randomUUID(), pagination: result.pagination },
    });
  });
  router.get('/:unitId/history', async (req, res) => {
    const result = await service.history(
      req.admin!,
      String(req.params.unitId),
      req.query,
    );
    res.json({
      data: result.data,
      meta: { request_id: randomUUID(), pagination: result.pagination },
    });
  });
  router.get('/:unitId/photos', async (req, res) => {
    const result = await service.photos(
      req.admin!,
      String(req.params.unitId),
      req.query,
    );
    res.json({
      data: result.data,
      meta: { request_id: randomUUID(), pagination: result.pagination },
    });
  });
  router.get('/:unitId/summary', async (req, res) => {
    if (Object.keys(req.query).length)
      throw new AuthError(400, 'INVALID_REQUEST');
    authSuccess(
      res,
      await service.summary(req.admin!, String(req.params.unitId)),
    );
  });
  router.post('/:unitId/photos', async (req, res) => {
    if (!req.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    authSuccess(
      res,
      await service.attachPhoto(
        req.admin!,
        String(req.params.unitId),
        req.body as unknown,
        req.get('Idempotency-Key'),
      ),
    );
  });
  for (const [path, action] of [
    ['/:unitId/condition', 'condition'],
    ['/:unitId/maintenance', 'maintenance_create'],
    ['/:unitId/maintenance/:maintenanceId/cancel', 'maintenance_cancel'],
  ] as const)
    router.post(path, async (req, res) => {
      if (!req.is('application/json'))
        throw new AuthError(400, 'INVALID_REQUEST');
      authSuccess(
        res,
        await service.command(
          req.admin!,
          String(req.params.unitId),
          action,
          req.body as unknown,
          req.get('Idempotency-Key'),
          !('maintenanceId' in req.params)
            ? undefined
            : String(req.params.maintenanceId),
        ),
      );
    });
  return router;
}
