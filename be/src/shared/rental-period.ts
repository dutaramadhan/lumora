import { AuthError } from '../modules/auth/auth.types.js';

export function calendarDate(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{3}-\d{2}-\d{2}$/.test(value))
    throw new AuthError(400, 'INVALID_RENTAL_PERIOD');
  const stamp = Date.parse(`${value}T00:00:00Z`);
  if (
    !Number.isFinite(stamp) ||
    new Date(stamp).toISOString().slice(0, 10) !== value
  )
    throw new AuthError(400, 'INVALID_RENTAL_PERIOD');
  return { text: value, stamp };
}
export function rentalPeriod(start: unknown, end: unknown) {
  const first = calendarDate(start),
    last = calendarDate(end);
  const days = (last.stamp - first.stamp) / 86400000;
  if (days < 1) throw new AuthError(400, 'INVALID_RENTAL_PERIOD');
  return { start: first.text, end: last.text, days };
}
