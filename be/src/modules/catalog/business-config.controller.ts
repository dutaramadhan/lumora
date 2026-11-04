import express from 'express';
import { requireRoles } from '../auth/auth.middleware.js';
import { authSuccess } from '../auth/auth.controller.js';
import { AuthError } from '../auth/auth.types.js';
import type { BusinessConfigService } from './business-config.service.js';
export function createBusinessConfigRouter(service: BusinessConfigService) {
  const router = express.Router();
  router.use(requireRoles('OWNER'));
  router.get('/', async (req, res) => {
    authSuccess(res, await service.get(req.admin!));
  });
  router.patch('/', async (req, res) => {
    if (!req.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    authSuccess(res, await service.update(req.admin!, req.body as unknown));
  });
  for (const action of ['approve', 'withdraw', 'preview'] as const)
    router.post(`/${action}`, async (req, res) => {
      if (!req.is('application/json'))
        throw new AuthError(400, 'INVALID_REQUEST');
      authSuccess(res, await service[action](req.admin!, req.body as unknown));
    });
  return router;
}
export function createPublicQuoteRouter(service: BusinessConfigService) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.post(
    '/:slug/quote',
    express.json({ limit: '16kb' }),
    async (req, res) => {
      if (!req.is('application/json'))
        throw new AuthError(400, 'INVALID_REQUEST');
      authSuccess(
        res,
        await service.publicQuote(String(req.params.slug), req.body as unknown),
      );
    },
  );
  return router;
}
