import { createHash } from 'node:crypto';
import { AuthError } from '../auth/auth.types.js';
import {
  object,
  uuid,
  version,
} from '../catalog/business-config.validation.js';
import { rentalPeriod } from '../../shared/rental-period.js';
import { checkoutInput } from './checkout.validation.js';

export const fingerprint = (value: string) =>
  createHash('sha256').update(value).digest('hex');
function text(value: unknown, max: number) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    value.includes('\0') ||
    Buffer.from(value).toString('utf8') !== value
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return value.trim();
}
export function commandKey(value: unknown) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{32,128}$/.test(value))
    throw new AuthError(400, 'INVALID_IDEMPOTENCY_KEY');
  return fingerprint(value);
}
export function manualReservationInput(value: unknown) {
  const input = object(value, ['booking', 'reason']);
  return {
    booking: checkoutInput(input.booking, true),
    reason: text(input.reason, 500),
  };
}
export type ReservationAction =
  'reschedule' | 'cancel' | 'approve-without-payment';
export function reservationCommandInput(
  action: ReservationAction,
  value: unknown,
) {
  const input = object(value, [
    'version',
    'reason',
    'policy_reference',
    ...(action === 'reschedule'
      ? ['rental_start', 'rental_end']
      : action === 'approve-without-payment'
        ? ['approved']
        : []),
  ]);
  if (action === 'approve-without-payment' && input.approved !== true)
    throw new AuthError(400, 'INVALID_REQUEST');
  return {
    version: version(input.version),
    reason: text(input.reason, 500),
    policy_reference: text(input.policy_reference, 200),
    period:
      action === 'reschedule'
        ? rentalPeriod(input.rental_start, input.rental_end)
        : null,
    approved: action === 'approve-without-payment',
  };
}
export const reservationId = (value: unknown) => uuid(value).toLowerCase();
