import { createHash } from 'node:crypto';
import { AuthError } from '../auth/auth.types.js';
import { object, uuid } from '../catalog/business-config.validation.js';
import { instant } from '../payments/manual.validation.js';
import { calendarDate, rentalPeriod } from '../../shared/rental-period.js';
import { normalizeWhatsapp } from './checkout.validation.js';

export const reservationStatuses = [
  'AWAITING_PAYMENT',
  'CONFIRMED',
  'PREPARING',
  'READY',
  'ON_RENT',
  'RETURNED',
  'COMPLETED',
  'EXPIRED',
  'CANCELLED',
] as const;
export const utc = (value: string | null) =>
  value?.replace(' ', 'T').replace(/\+00(?::00)?$/, 'Z') ?? null;
function scalar(value: unknown, max = 500) {
  if (value === undefined) return null;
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
function choice(value: unknown, values: readonly string[]) {
  const text = scalar(value);
  if (text && !values.includes(text))
    throw new AuthError(400, 'INVALID_REQUEST');
  return text;
}
export const readId = (value: unknown) => uuid(value).toLowerCase();
export function listFilter(value: unknown) {
  const q = object(value, [
    'status',
    'payment_state',
    'booking_code',
    'name',
    'whatsapp',
    'unit_id',
    'start',
    'end',
    'after',
  ]);
  const period =
    q.start !== undefined || q.end !== undefined
      ? rentalPeriod(q.start, q.end)
      : null;
  const code = scalar(q.booking_code, 64);
  if (code && !/^[A-Za-z0-9_-]+$/.test(code))
    throw new AuthError(400, 'INVALID_REQUEST');
  return {
    status: choice(q.status, reservationStatuses),
    payment_state: choice(q.payment_state, [
      'UNPAID',
      'PARTIALLY_PAID',
      'PAID',
      'OVERPAID',
    ]),
    code,
    name: scalar(q.name, 150),
    phone: q.whatsapp === undefined ? null : normalizeWhatsapp(q.whatsapp),
    unit: q.unit_id === undefined ? null : readId(q.unit_id),
    start: period?.start ?? null,
    end: period?.end ?? null,
    after: scalar(q.after, 1000),
  };
}
export type ReservationFilter = ReturnType<typeof listFilter>;
export function monthFilter(value: unknown) {
  const q = object(value, ['month', 'unit_id', 'after']);
  if (
    typeof q.month !== 'string' ||
    !/^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/.test(q.month) ||
    q.month > '9998-12'
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  const start = calendarDate(q.month + '-01'),
    next = new Date(start.stamp);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return {
    start: start.text,
    end: next.toISOString().slice(0, 10),
    unit: q.unit_id === undefined ? null : readId(q.unit_id),
    after: scalar(q.after, 1000),
  };
}
export type MonthFilter = ReturnType<typeof monthFilter>;
export function detailFilter(value: unknown) {
  const q = object(value, ['timeline_after']);
  return scalar(q.timeline_after, 1000);
}
export function cursorScope(kind: string, filter: unknown) {
  return (
    kind +
    ':' +
    createHash('sha256').update(JSON.stringify(filter)).digest('hex')
  );
}
export function decodeCursor(
  value: string | null,
  scope: string,
  calendar = false,
) {
  if (!value) return null;
  try {
    if (!/^[A-Za-z0-9_-]{1,1000}$/.test(value)) throw new Error();
    const row = object(
      JSON.parse(Buffer.from(value, 'base64url').toString('utf8')),
      ['at', 'id', 'kind', 'scope'],
    );
    if (
      row.scope !== scope ||
      typeof row.kind !== 'string' ||
      ![
        '',
        'BOOKING_CREATED',
        'COMMAND',
        'PAYMENT_EVENT',
        'ACTIVITY',
        'BOOKING',
        'MAINTENANCE',
      ].includes(row.kind)
    )
      throw new Error();
    return {
      at: calendar ? calendarDate(row.at).text : instant(row.at),
      id: readId(row.id),
      kind: row.kind,
    };
  } catch {
    throw new AuthError(400, 'INVALID_CURSOR');
  }
}
export function encodeCursor(
  row: Record<string, unknown>,
  scope: string,
  calendar = false,
) {
  return Buffer.from(
    JSON.stringify({
      at: calendar ? row.start_date : utc(row.created_at as string),
      id: row.id,
      kind: row.kind ?? '',
      scope,
    }),
  ).toString('base64url');
}
