import express from 'express';
import { authSuccess } from '../auth/auth.controller.js';
import { requireRoles } from '../auth/auth.middleware.js';
import { MAX_UPLOAD } from './media.image.js';
import type { MediaService } from './media.service.js';
import { AuthError } from '../auth/auth.types.js';
export function createAdminMediaRouter(service: MediaService) {
  const router = express.Router();
  for (const path of ['/placements', '/placements/:packageId']) {
    router.get(path, requireRoles('OWNER'), async (req, res) => {
      authSuccess(
        res,
        await service.placements(
          req.admin!,
          req.params.packageId as string | undefined,
        ),
      );
    });
    router.patch(
      path,
      requireRoles('OWNER'),
      express.json({ limit: '192kb' }),
      async (req, res) => {
        if (!req.is('application/json'))
          throw new AuthError(400, 'INVALID_REQUEST');
        authSuccess(
          res,
          await service.savePlacements(
            req.admin!,
            req.body,
            req.params.packageId as string | undefined,
          ),
        );
      },
    );
  }
  router.get('/:id/preview', requireRoles('OWNER'), async (req, res) => {
    const image = await service.privatePreview(
      req.admin!,
      String(req.params.id),
    );
    res
      .set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
      .type('image/webp')
      .send(image);
  });
  router.get('/', async (req, res) => {
    authSuccess(res, await service.list(req.admin!));
  });
  for (const [path, kind] of [
    ['product', 'PRODUCT'],
    ['evidence', 'EVIDENCE'],
  ] as const) {
    router.post(
      `/${path}`,
      requireRoles(
        ...(kind === 'PRODUCT'
          ? ['OWNER' as const]
          : ['OWNER' as const, 'ADMIN' as const]),
      ),
      (req, _res, next) => {
        if (
          (req.get('Content-Encoding') ?? 'identity') !== 'identity' ||
          !req.is(['image/jpeg', 'image/png', 'image/webp'])
        )
          throw new AuthError(400, 'INVALID_REQUEST');
        next();
      },
      express.raw({
        type: ['image/jpeg', 'image/png', 'image/webp'],
        limit: MAX_UPLOAD,
        inflate: false,
      }),
      async (req, res) => {
        res.status(201);
        authSuccess(
          res,
          await service.upload(
            req.admin!,
            kind,
            req.body as unknown,
            req.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() ?? '',
          ),
        );
      },
    );
  }
  router.get('/:id/content', async (req, res) => {
    const file = await service.privateContent(
      req.admin!,
      String(req.params.id),
    );
    res
      .set({
        'Content-Type': file.original_type,
        'Content-Disposition': 'attachment; filename="evidence"',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      })
      .send(file.original);
  });
  for (const action of ['publish', 'withdraw', 'archive'] as const) {
    router.post(`/:id/${action}`, requireRoles('OWNER'), async (req, res) => {
      if (!req.is('application/json'))
        throw new AuthError(400, 'INVALID_REQUEST');
      authSuccess(
        res,
        await service.change(
          req.admin!,
          String(req.params.id),
          action,
          req.body as unknown,
        ),
      );
    });
  }
  return router;
}
export function createPublicMediaRouter(service: MediaService) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    next();
  });
  router.get('/:id', async (req, res) => {
    const image = await service.publicContent(String(req.params.id));
    res.type('image/webp').send(image);
  });
  return router;
}
