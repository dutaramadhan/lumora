import express from 'express';
import { authSuccess } from '../auth/auth.controller.js';
import { requireRoles } from '../auth/auth.middleware.js';
import { AuthError } from '../auth/auth.types.js';
import type { RentalPackageService } from './rental-package.service.js';

export function createAdminPackageRouter(service: RentalPackageService) {
  const router = express.Router();
  router.use(requireRoles('OWNER'));
  router.get('/', async (req, res) => {
    authSuccess(res, await service.list(req.admin!));
  });
  router.use((req, _res, next) => {
    if (!req.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    next();
  });
  router.post('/', async (req, res) => {
    authSuccess(
      res.status(201),
      await service.create(req.admin!, req.body as unknown),
    );
  });
  router.patch('/:id', async (req, res) => {
    authSuccess(
      res,
      await service.update(
        req.admin!,
        String(req.params.id),
        req.body as unknown,
      ),
    );
  });
  for (const action of ['approve', 'archive', 'preview'] as const) {
    router.post(`/:id/${action}`, async (req, res) => {
      authSuccess(
        res,
        await service[action](
          req.admin!,
          String(req.params.id),
          req.body as unknown,
        ),
      );
    });
  }
  return router;
}

export function createPublicPackageRouter(service: RentalPackageService) {
  const router = express.Router();
  router.get('/:slug/packages', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    authSuccess(res, await service.publicList(String(req.params.slug)));
  });
  router.post(
    '/:slug/packages/:id/quote',
    express.json({ limit: '16kb' }),
    async (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (!req.is('application/json'))
        throw new AuthError(400, 'INVALID_REQUEST');
      authSuccess(
        res,
        await service.publicQuote(
          String(req.params.slug),
          String(req.params.id),
          req.body as unknown,
        ),
      );
    },
  );
  return router;
}
