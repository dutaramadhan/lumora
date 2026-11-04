import { timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import type { AuthConfig } from './auth.config.js';
import type { AuthService } from './auth.service.js';
import { AuthError, type AdminRole } from './auth.types.js';

export function readAdminCookie(request: Request): string | null {
  const values = (request.headers.cookie ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('lumora_admin='));
  if (values.length !== 1) return null;
  const token = values[0]?.slice('lumora_admin='.length) ?? '';
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}

export function checkOrigin(request: Request, config: AuthConfig): void {
  let origin = request.get('Origin');
  if (!origin) {
    try {
      origin = new URL(request.get('Referer') ?? '').origin;
    } catch {
      origin = undefined;
    }
  }
  if (origin !== config.publicOrigin) throw new AuthError(403, 'CSRF_INVALID');
}

export function authenticateAdmin(service: AuthService): RequestHandler {
  return async (request, _response, next) => {
    request.admin = await service.authenticate(readAdminCookie(request));
    next();
  };
}

export function requireRoles(...roles: AdminRole[]): RequestHandler {
  return (request, _response, next) => {
    if (!request.admin) throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
    if (!roles.includes(request.admin.role))
      throw new AuthError(403, 'ACCESS_DENIED');
    next();
  };
}

export function protectAdminMutation(config: AuthConfig): RequestHandler {
  return (request, _response, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      checkOrigin(request, config);
      const supplied = request.get('X-CSRF-Token') ?? '';
      const expected = request.admin?.csrf_token ?? '';
      if (
        !/^[a-f0-9]{64}$/.test(supplied) ||
        expected.length !== 64 ||
        !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
      )
        throw new AuthError(403, 'CSRF_INVALID');
    }
    next();
  };
}
