import { timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import type { AuthConfig } from '../auth/auth.config.js';
import { checkOrigin } from '../auth/auth.middleware.js';
import { AuthError } from '../auth/auth.types.js';
import type { BookingService } from './booking.service.js';
export function readBookingCookie(req: Request) {
  const values = (req.headers.cookie ?? '')
    .split(';')
    .map((value) => value.trim())
    .filter((value) => value.startsWith('lumora_booking='));
  if (values.length !== 1) return null;
  const token = values[0]!.slice('lumora_booking='.length);
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}
export function authenticateBooking(service: BookingService): RequestHandler {
  return async (req, _res, next) => {
    req.booking = await service.authenticate(readBookingCookie(req));
    next();
  };
}
export function protectBookingMutation(config: AuthConfig): RequestHandler {
  return (req, _res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      checkOrigin(req, config);
      const supplied = req.get('X-CSRF-Token') ?? '',
        expected = req.booking?.csrf_token ?? '';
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
