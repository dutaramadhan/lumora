import { randomUUID } from 'node:crypto';
import express, { type ErrorRequestHandler, type Response } from 'express';
import type { AuthConfig } from './auth.config.js';
import {
  authenticateAdmin,
  checkOrigin,
  protectAdminMutation,
  readAdminCookie,
} from './auth.middleware.js';
import { normalizeEmail, type AuthService } from './auth.service.js';
import { AuthError } from './auth.types.js';
import { createUserRouter } from './users.controller.js';

export function authSuccess(response: Response, data: unknown) {
  return response.json({ data, meta: { request_id: randomUUID() } });
}

export const authErrorHandler: ErrorRequestHandler = (
  error: unknown,
  _request,
  response,
  _next,
) => {
  if (response.headersSent) {
    _next(error);
    return;
  }
  const known = error instanceof AuthError;
  const parserError =
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    ['entity.parse.failed', 'entity.too.large', 'request.aborted'].includes(
      String(error.type),
    );
  const status = known ? error.status : parserError ? 400 : 500;
  const code = known
    ? error.code
    : parserError
      ? 'INVALID_REQUEST'
      : 'INTERNAL_ERROR';
  if (status === 429) response.set('Retry-After', '900');
  response.status(status).json({
    error: {
      code,
      message:
        status === 401
          ? 'Email atau sesi tidak valid. Silakan masuk kembali.'
          : 'Permintaan tidak dapat diproses.',
      details: {},
    },
    meta: { request_id: randomUUID() },
  });
};

export function createAdminRouter(service: AuthService, config: AuthConfig) {
  const router = express.Router();
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'private, no-store');
    next();
  });
  const parseJson = express.json({ limit: '16kb' });
  router.use((request, response, next) => {
    // Larger operational and visual edits are parsed after authentication and CSRF.
    if (
      (request.method === 'POST' &&
        /^\/reservations\/[^/]+\/handover\/?$/i.test(request.path)) ||
      (request.method === 'PATCH' &&
        /^\/media\/placements(?:\/[^/]+)?\/?$/i.test(request.path))
    )
      return next();
    return parseJson(request, response, next);
  });
  router.post('/auth/login', async (request, response) => {
    checkOrigin(request, config);
    if (!request.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    const body: unknown = request.body;
    if (
      typeof body !== 'object' ||
      body === null ||
      Array.isArray(body) ||
      !('email' in body) ||
      !('password' in body) ||
      typeof body.password !== 'string' ||
      body.password.length < 1 ||
      body.password.length > 128 ||
      Object.keys(body).some((key) => !['email', 'password'].includes(key))
    )
      throw new AuthError(400, 'INVALID_REQUEST');
    const email = normalizeEmail(body.email);
    const result = await service.login(
      email,
      body.password,
      request.socket.remoteAddress ?? 'unknown',
      readAdminCookie(request),
    );
    response.cookie('lumora_admin', result.token, {
      httpOnly: true,
      secure: config.secureCookie,
      sameSite: 'lax',
      path: '/',
      maxAge: 8 * 60 * 60 * 1000,
    });
    authSuccess(response, { user: result.user, csrf_token: result.csrf_token });
  });
  // Future /api/admin modules mount after this router, inheriting authentication
  // and unsafe-method CSRF; each owner-only handler also uses requireRoles('OWNER').
  router.use(authenticateAdmin(service), protectAdminMutation(config));
  router.get('/me', (request, response) => {
    const session = request.admin;
    if (!session) throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
    authSuccess(response, {
      user: { id: session.user_id, role: session.role },
      csrf_token: session.csrf_token,
    });
  });
  router.post('/auth/logout', async (request, response) => {
    if (!request.admin) throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
    await service.logout(request.admin);
    response.clearCookie('lumora_admin', {
      httpOnly: true,
      secure: config.secureCookie,
      sameSite: 'lax',
      path: '/',
    });
    authSuccess(response, { logged_out: true });
  });
  router.use('/users', createUserRouter(service.users));
  return router;
}
