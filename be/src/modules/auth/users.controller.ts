import express from 'express';
import { randomUUID } from 'node:crypto';
import { authSuccess } from './auth.controller.js';
import { requireRoles } from './auth.middleware.js';
import { AuthError } from './auth.types.js';
import type { UserService } from './users.service.js';

export function createUserRouter(service: UserService) {
  const router = express.Router();
  router.use(requireRoles('OWNER'));
  router.get('/', async (request, response) => {
    if (
      Object.keys(request.query).some(
        (key) => !['page', 'page_size'].includes(key),
      )
    )
      throw new AuthError(400, 'INVALID_REQUEST');
    const integer = (value: unknown, fallback: number, max: number) => {
      if (value === undefined) return fallback;
      if (
        typeof value !== 'string' ||
        !/^[1-9][0-9]*$/.test(value) ||
        !Number.isSafeInteger(Number(value)) ||
        Number(value) > max
      )
        throw new AuthError(400, 'INVALID_REQUEST');
      return Number(value);
    };
    const page = integer(request.query.page, 1, 1000000);
    const pageSize = integer(request.query.page_size, 20, 100);
    const result = await service.list(request.admin!, page, pageSize);
    response.json({
      data: { items: result.items },
      meta: {
        request_id: randomUUID(),
        pagination: { page, page_size: pageSize, total: result.total },
      },
    });
  });
  router.post('/', async (request, response) => {
    if (!request.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    const user = await service.create(request.admin!, request.body as unknown);
    response.status(201);
    authSuccess(response, { user });
  });
  router.patch('/:id', async (request, response) => {
    if (!request.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    authSuccess(response, {
      user: await service.update(
        request.admin!,
        String(request.params.id),
        request.body as unknown,
      ),
    });
  });
  return router;
}
