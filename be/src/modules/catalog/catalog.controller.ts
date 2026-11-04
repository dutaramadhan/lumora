import express, { type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { AuthError } from '../auth/auth.types.js';
import { requireRoles } from '../auth/auth.middleware.js';
import type { CatalogService } from './catalog.service.js';
function success(response: Response, data: unknown) {
  response.json({ data, meta: { request_id: randomUUID() } });
}
export function createPublicCatalogRouter(service: CatalogService) {
  const router = express.Router();
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/:slug', async (request, response) => {
    success(response, await service.publicProduct(String(request.params.slug)));
  });
  return router;
}
export function createAdminCatalogRouter(service: CatalogService) {
  const router = express.Router();
  router.use(requireRoles('OWNER'));
  router.get('/:slug', async (request, response) => {
    success(
      response,
      await service.get(request.admin!, String(request.params.slug)),
    );
  });
  router.patch('/:slug', async (request, response) => {
    if (!request.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    success(
      response,
      await service.update(
        request.admin!,
        String(request.params.slug),
        request.body as unknown,
      ),
    );
  });
  router.post('/:slug/publish', async (request, response) => {
    if (!request.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    success(
      response,
      await service.publish(
        request.admin!,
        String(request.params.slug),
        request.body as unknown,
      ),
    );
  });
  router.post('/:slug/unpublish', async (request, response) => {
    if (!request.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    success(
      response,
      await service.unpublish(
        request.admin!,
        String(request.params.slug),
        request.body as unknown,
      ),
    );
  });
  return router;
}
