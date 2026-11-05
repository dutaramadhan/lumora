import express from 'express';
import { authSuccess } from '../auth/auth.controller.js';
import type { AvailabilityService } from './availability.service.js';

export function createAvailabilityRouter(service: AvailabilityService) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/', async (req, res) => {
    authSuccess(res, await service.check(req.query));
  });
  return router;
}
