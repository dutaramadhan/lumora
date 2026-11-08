import type { PoolClient } from 'pg';
import { AuthError } from '../auth/auth.types.js';

export interface PaymentSummary {
  reservation_id: string;
  rental_total: string;
  gross_verified_received: string;
  verified_refunds: string;
  net_paid: string;
  outstanding: string;
  overpaid: string;
  unresolved_received_funds: string;
  aggregate_payment_state: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'OVERPAID';
  pending_attempts: string;
  review_attempts: string;
}
// Internal data access only: callers own authorization and transaction/lock order.
// No route or provider verifier is enabled by adding payment persistence.
export async function readPaymentSummary(
  client: Pick<PoolClient, 'query'>,
  reservationId: string,
) {
  const row = (
    await client.query<PaymentSummary>(
      `SELECT reservation_id,rental_total::text,gross_verified_received::text,
    verified_refunds::text,net_paid::text,outstanding::text,overpaid::text,unresolved_received_funds::text,
    aggregate_payment_state,pending_attempts::text,review_attempts::text FROM lumora.reservation_payment_totals WHERE reservation_id=$1`,
      [reservationId],
    )
  ).rows[0];
  if (!row) throw new AuthError(404, 'NOT_FOUND');
  return row;
}
