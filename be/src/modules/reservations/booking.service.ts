import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { AuthError } from '../auth/auth.types.js';
import type { AuthConfig } from '../auth/auth.config.js';
import { normalizeWhatsapp } from './checkout.validation.js';
import { createBookingRepository } from './booking.repository.js';
const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');
export async function createBookingService(pool: Pool, config: AuthConfig) {
  const repository = createBookingRepository(pool);
  await repository.checkSchema();
  return {
    async lookup(value: unknown, source: string, previous: string | null) {
      const bucket = (kind: string, value: string) =>
        createHmac('sha256', config.sessionSecret)
          .update(kind + '\0' + value)
          .digest('hex');
      if (!(await repository.consumeSource(bucket('booking-source', source))))
        throw new AuthError(429, 'RATE_LIMITED');
      if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.keys(value).some(
          (key) => !['booking_code', 'whatsapp'].includes(key),
        )
      )
        throw new AuthError(400, 'INVALID_REQUEST');
      const input = value as Record<string, unknown>;
      const code =
        typeof input.booking_code === 'string' ? input.booking_code.trim() : '';
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(code))
        throw new AuthError(404, 'NOT_FOUND');
      if (!(await repository.consumeCode(bucket('booking-code', code))))
        throw new AuthError(429, 'RATE_LIMITED');
      let phone: string;
      try {
        phone = normalizeWhatsapp(input.whatsapp);
      } catch {
        throw new AuthError(404, 'NOT_FOUND');
      }
      const token = randomBytes(32).toString('hex'),
        csrf = randomBytes(32).toString('hex');
      const booking = await repository.lookup(
        code,
        phone,
        hash(token),
        csrf,
        previous ? hash(previous) : null,
      );
      return { token, booking };
    },
    async authenticate(token: string | null) {
      if (!token) throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
      return repository.authenticate(hash(token));
    },
    read: repository.read,
    logout: repository.logout,
  };
}
export type BookingService = Awaited<ReturnType<typeof createBookingService>>;
