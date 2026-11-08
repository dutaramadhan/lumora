import { AuthError } from '../auth/auth.types.js';
export const providerRefundMethods = [
  'credit_card',
  'gopay',
  'shopeepay',
  'dana',
  'ovo',
  'qris',
  'kredivo',
  'akulaku',
];
import {
  decodeProviderStatus,
  providerTime,
} from './notification.validation.js';

export interface RefundExpectation {
  provider_order_id: string;
  provider_transaction_id: string;
  merchant_id: string;
  amount: string;
  method: string | null;
  refund_amount: string;
  provider_refund_id: string;
  reference: string;
}
export function verifyProviderRefund(
  raw: unknown,
  expected: RefundExpectation,
) {
  const status = decodeProviderStatus(raw);
  if (
    status.order !== expected.provider_order_id ||
    status.transaction !== expected.provider_transaction_id ||
    status.merchant !== expected.merchant_id ||
    status.amount !== expected.amount ||
    status.code !== '200' ||
    (expected.method !== null && status.method !== expected.method) ||
    (status.fraud !== null && status.fraud !== 'accept') ||
    (status.method === 'credit_card' && status.fraud !== 'accept') ||
    !['refund', 'partial_refund'].includes(status.state)
  )
    throw new AuthError(422, 'REFUND_VERIFICATION_FAILED');
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('refunds' in raw) ||
    !Array.isArray(raw.refunds) ||
    raw.refunds.length > 100
  )
    throw new AuthError(409, 'REFUND_NOT_CONFIRMED');
  const matches = raw.refunds.filter((value) => {
    if (!value || typeof value !== 'object') return false;
    const id = value.refund_chargeback_id;
    const canonical =
      typeof id === 'number' && Number.isSafeInteger(id) && id > 0
        ? String(id)
        : typeof id === 'string' && /^[1-9][0-9]{0,18}$/.test(id)
          ? id
          : null;
    return canonical === expected.provider_refund_id;
  });
  if (matches.length !== 1) throw new AuthError(409, 'REFUND_NOT_CONFIRMED');
  const match = matches[0] as Record<string, unknown>;
  if (
    match.refund_key !== expected.reference ||
    match.refund_amount !== expected.refund_amount + '.00'
  )
    throw new AuthError(422, 'REFUND_VERIFICATION_FAILED');
  if (
    typeof match.refund_method !== 'string' ||
    !['online', 'offline'].includes(match.refund_method) ||
    typeof match.bank_confirmed_at !== 'string'
  )
    throw new AuthError(409, 'REFUND_NOT_CONFIRMED');
  let time: string;
  try {
    time = providerTime(match.bank_confirmed_at);
  } catch {
    throw new AuthError(409, 'REFUND_NOT_CONFIRMED');
  }
  return {
    refunded_at: time,
    reference: 'midtrans-bank-confirmed:' + expected.provider_refund_id,
    evidence_id: null,
  };
}
