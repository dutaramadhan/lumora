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
// Physical handoff cannot borrow later verification or review resolution to
// justify an earlier actual timestamp. Rental credit still uses current truth.
export async function requireHandoffPayment(
  client: PoolClient,
  id: string,
  occurredAt: string,
) {
  const current = await readPaymentSummary(client, id);
  if (
    current.review_attempts !== '0' ||
    current.unresolved_received_funds !== '0'
  )
    throw new AuthError(409, 'PAYMENT_REVIEW_REQUIRED');
  const row = (
    await client.query<{
      dp_due: string;
      verified_at_handoff: string;
      later_resolution: boolean;
    }>(
      `SELECT dp_due::text,
 ((SELECT coalesce(sum(amount),0) FROM lumora.payments WHERE reservation_id=r.id AND status='PAID' AND verified_at<=$2::timestamptz)-(SELECT coalesce(sum(f.amount),0) FROM lumora.payment_refunds f JOIN lumora.payments p ON p.id=f.payment_id WHERE p.reservation_id=r.id AND f.status='VERIFIED'))::text verified_at_handoff,
 EXISTS(SELECT 1 FROM lumora.payment_review_resolutions WHERE reservation_id=r.id AND created_at>$2::timestamptz) later_resolution
 FROM lumora.reservations r WHERE id=$1`,
      [id, occurredAt],
    )
  ).rows[0]!;
  if (
    BigInt(current.net_paid) < BigInt(row.dp_due) ||
    BigInt(row.verified_at_handoff) < BigInt(row.dp_due) ||
    row.later_resolution
  )
    throw new AuthError(409, 'PAYMENT_REQUIRED');
  return current;
}
