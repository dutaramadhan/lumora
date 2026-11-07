import express from 'express';
import type { AuthConfig } from '../auth/auth.config.js';
import { authSuccess } from '../auth/auth.controller.js';
import { checkOrigin } from '../auth/auth.middleware.js';
import { AuthError } from '../auth/auth.types.js';
import { object } from '../catalog/business-config.validation.js';
import {
  authenticateBooking,
  protectBookingMutation,
  readBookingCookie,
} from './booking.middleware.js';
import type { BookingService } from './booking.service.js';
export function createBookingRouter(
  service: BookingService,
  config: AuthConfig,
) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    res.vary('Cookie');
    next();
  });
  router.use(express.json({ limit: '4kb' }));
  router.post('/lookup', async (req, res) => {
    checkOrigin(req, config);
    if (!req.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    const result = await service.lookup(
      req.body as unknown,
      req.socket.remoteAddress ?? 'unknown',
      readBookingCookie(req),
    );
    res.cookie('lumora_booking', result.token, {
      httpOnly: true,
      secure: config.secureCookie,
      sameSite: 'lax',
      path: '/',
      maxAge: 15 * 60 * 1000,
    });
    authSuccess(res, result.booking);
  });
  router.use(authenticateBooking(service), protectBookingMutation(config));
  router.post('/logout', async (req, res) => {
    if (!req.is('application/json'))
      throw new AuthError(400, 'INVALID_REQUEST');
    object(req.body, []);
    await service.logout(req.booking!);
    res.clearCookie('lumora_booking', {
      httpOnly: true,
      secure: config.secureCookie,
      sameSite: 'lax',
      path: '/',
    });
    authSuccess(res, { logged_out: true });
  });
  router.get('/:reservationId', async (req, res) => {
    const id = String(req.params.reservationId).toLowerCase();
    if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
      throw new AuthError(404, 'NOT_FOUND');
    authSuccess(res, await service.read(req.booking!, id));
  });
  return router;
}
