import { createHash, timingSafeEqual } from 'node:crypto';
import { AuthError } from '../auth/auth.types.js';

export const providerStates = [
  'authorize',
  'pending',
  'capture',
  'settlement',
  'deny',
  'cancel',
  'expire',
  'failure',
  'refund',
  'partial_refund',
] as const;
export type ProviderState = (typeof providerStates)[number];
export interface ProviderStatus {
  order: string;
  merchant: string;
  transaction: string;
  amount: string;
  code: string;
  state: ProviderState;
  fraud: 'accept' | 'deny' | 'challenge' | null;
  method: string;
  receivedAt: string | null;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AuthError(400, 'INVALID_NOTIFICATION');
  return value as Record<string, unknown>;
}
function field(row: Record<string, unknown>, key: string, pattern: RegExp) {
  const value = row[key];
  if (typeof value !== 'string' || !pattern.test(value))
    throw new AuthError(400, 'INVALID_NOTIFICATION');
  return value;
}
export function verifyNotification(value: unknown, serverKey: string) {
  const row = record(value);
  const order = field(row, 'order_id', /^[A-Za-z0-9._~-]{1,50}$/);
  const code = field(row, 'status_code', /^[0-9]{3}$/);
  const gross = field(row, 'gross_amount', /^[1-9][0-9]{0,18}\.00$/);
  const signature = field(row, 'signature_key', /^[a-f0-9]{128}$/i);
  const expected = createHash('sha512')
    .update(order + code + gross + serverKey)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex')))
    throw new AuthError(401, 'INVALID_NOTIFICATION');
  return decodeProviderStatus(row, false);
}

// Midtrans's plain local timestamps are Asia/Jakarta, never the host timezone.
export function providerTime(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
  )
    throw new AuthError(400, 'INVALID_NOTIFICATION');
  const time = Date.parse(value.replace(' ', 'T') + '+07:00');
  if (
    !Number.isFinite(time) ||
    value.slice(0, 4) === '0000' ||
    new Date(time + 7 * 3600000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ') !== value
  )
    throw new AuthError(400, 'INVALID_NOTIFICATION');
  return new Date(time).toISOString();
}
export function decodeProviderStatus(
  value: unknown,
  authoritative = true,
): ProviderStatus {
  const row = record(value);
  const state = field(row, 'transaction_status', /^[a-z_]{1,24}$/);
  if (!providerStates.some((s) => s === state))
    throw new AuthError(400, 'INVALID_NOTIFICATION');
  const fraud = row.fraud_status ?? null;
  if (
    fraud !== null &&
    (typeof fraud !== 'string' ||
      !['accept', 'deny', 'challenge'].includes(fraud))
  )
    throw new AuthError(400, 'INVALID_NOTIFICATION');
  if (row.currency !== undefined && row.currency !== 'IDR')
    throw new AuthError(400, 'INVALID_NOTIFICATION');
  const amount = field(row, 'gross_amount', /^[1-9][0-9]{0,18}\.00$/).slice(
    0,
    -3,
  );
  if (BigInt(amount) > 9223372036854775807n)
    throw new AuthError(400, 'INVALID_NOTIFICATION');
  const success =
    (state === 'settlement' || state === 'capture') &&
    (fraud === null || fraud === 'accept');
  return {
    order: field(row, 'order_id', /^[A-Za-z0-9._~-]{1,50}$/),
    merchant: field(row, 'merchant_id', /^[A-Za-z0-9_-]{1,128}$/),
    transaction: field(row, 'transaction_id', /^[A-Za-z0-9._~-]{1,256}$/),
    amount,
    code: field(row, 'status_code', /^[0-9]{3}$/),
    state: state as ProviderState,
    fraud: fraud as ProviderStatus['fraud'],
    method: field(row, 'payment_type', /^[a-z][a-z0-9_]{0,39}$/),
    receivedAt:
      authoritative && success
        ? providerTime(
            state === 'settlement' ? row.settlement_time : row.transaction_time,
          )
        : null,
  };
}
export function eventDigest(status: ProviderStatus, marker: string) {
  // Signature, raw body, PII and transport-only extras never enter history.
  return createHash('sha256')
    .update(
      JSON.stringify([
        marker,
        status.order,
        status.merchant,
        status.transaction,
        status.amount,
        status.code,
        status.state,
        status.fraud,
        status.method,
        status.receivedAt,
      ]),
    )
    .digest('hex');
}
