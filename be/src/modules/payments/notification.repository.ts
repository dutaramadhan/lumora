import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  createAllocationService,
  type AllocationTransaction,
} from '../inventory/allocation.service.js';
import { AuthError } from '../auth/auth.types.js';
import { eventDigest, type ProviderStatus } from './notification.validation.js';

interface ExpectedPayment {
  id: string;
  product_id: string;
  reservation_id: string;
  provider_order_id: string;
  merchant_id: string;
  amount: string;
  provider_transaction_id: string | null;
  method: string | null;
  status: string;
  kind: string;
  currency: string;
}
type Allocator = ReturnType<typeof createAllocationService>;

export function createNotificationRepository(
  pool: Pool,
  allocator: Allocator = createAllocationService(pool),
  source: 'WEBHOOK' | 'RECONCILIATION' = 'WEBHOOK',
) {
  async function expected(order: string) {
    return (
      await pool.query<ExpectedPayment>(
        `SELECT p.*,r.product_id FROM lumora.payments p JOIN lumora.reservations r ON r.id=p.reservation_id
       WHERE p.source='MIDTRANS' AND p.provider_order_id=$1`,
        [order],
      )
    ).rows[0];
  }
  async function event(
    client: PoolClient,
    id: string,
    status: ProviderStatus,
    outcome: string,
    reason: string,
    marker: string,
  ) {
    return (
      await client.query(
        `INSERT INTO lumora.payment_events(id,payment_id,event_digest,source,outcome,reason_code,provider_status,status_code,fraud_status)
       VALUES($1,$2,$3,$9,$4,$5,$6,$7,$8) ON CONFLICT(payment_id,event_digest) DO NOTHING RETURNING id`,
        [
          randomUUID(),
          id,
          eventDigest(status, marker),
          outcome,
          reason,
          status.state,
          status.code,
          status.fraud,
          source,
        ],
      )
    ).rowCount;
  }
  async function locked<T>(
    payment: ExpectedPayment,
    work: (tx: AllocationTransaction, row: ExpectedPayment) => Promise<T>,
  ) {
    return allocator.withProduct(payment.product_id, async (tx) => {
      await tx.client.query(
        'SELECT id FROM lumora.reservations WHERE id=$1 FOR UPDATE',
        [payment.reservation_id],
      );
      await tx.client.query(
        'SELECT id FROM lumora.inventory_units WHERE product_id=$1 ORDER BY id FOR UPDATE',
        [payment.product_id],
      );
      await tx.client.query(
        'SELECT id FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id,id FOR UPDATE',
        [payment.reservation_id],
      );
      const row = (
        await tx.client.query<ExpectedPayment>(
          'SELECT * FROM lumora.payments WHERE id=$1 FOR UPDATE',
          [payment.id],
        )
      ).rows[0];
      if (!row) throw new AuthError(404, 'NOT_FOUND');
      return work(tx, row);
    });
  }
  return {
    expected,
    async reject(payment: ExpectedPayment, status: ProviderStatus) {
      await locked(payment, async ({ client }) => {
        await event(
          client,
          payment.id,
          status,
          'REJECTED',
          'MISMATCH',
          'mismatch',
        );
      });
    },
    async apply(payment: ExpectedPayment, status: ProviderStatus) {
      return locked(payment, async (tx, row) => {
        const { client } = tx;
        const transactionOwner = (
          await client.query(
            'SELECT id FROM lumora.payments WHERE provider_transaction_id=$1',
            [status.transaction],
          )
        ).rows[0];
        if (
          row.provider_order_id !== status.order ||
          row.merchant_id !== status.merchant ||
          row.amount !== status.amount ||
          row.currency !== 'IDR' ||
          (row.provider_transaction_id !== null &&
            row.provider_transaction_id !== status.transaction) ||
          (row.method !== null && row.method !== status.method) ||
          (transactionOwner && transactionOwner.id !== row.id)
        ) {
          await event(
            client,
            row.id,
            status,
            'REJECTED',
            'MISMATCH',
            'mismatch',
          );
          return false;
        }
        // Serialize/deduplicate after authoritative network work, so a failed
        // final transaction does not suppress the provider's next delivery.
        const digest = eventDigest(status, 'status');
        if (
          (
            await client.query(
              'SELECT id FROM lumora.payment_events WHERE payment_id=$1 AND event_digest=$2',
              [row.id, digest],
            )
          ).rowCount
        )
          return true;
        let outcome = 'VERIFIED',
          reason = 'VERIFIED_PAYMENT',
          action: string | null = null;
        const paid = ['PAID', 'PAID_NEEDS_REVIEW'].includes(row.status);
        const success =
          status.code === '200' &&
          (status.state === 'settlement' ||
            (status.state === 'capture' &&
              status.method === 'credit_card' &&
              status.fraud === 'accept')) &&
          (status.fraud === null || status.fraud === 'accept') &&
          (status.method !== 'credit_card' || status.fraud === 'accept');
        if (success) {
          if (paid) {
            outcome = 'IGNORED';
            reason = 'DUPLICATE';
          } else {
            const otherFunds = (
              await client.query(
                'SELECT id FROM lumora.payments WHERE reservation_id=$1 AND id<>$2 AND verified_at IS NOT NULL',
                [row.reservation_id, row.id],
              )
            ).rowCount;
            // Initial money can confirm only its original held agreement.
            // FINAL credit checks the current ledger without changing inventory.
            const agreement = (
              await client.query(
                "SELECT (pricing_snapshot->>'initial_payment')=$2 AS amount_matches FROM lumora.reservations WHERE id=$1",
                [row.reservation_id, row.amount],
              )
            ).rows[0];
            const finalSafe =
              row.kind === 'FINAL' &&
              (
                await client.query<{ safe: boolean }>(
                  'SELECT lumora.final_payment_eligible($1) safe',
                  [row.id],
                )
              ).rows[0]!.safe;
            const safe =
              finalSafe ||
              (row.kind !== 'FINAL' &&
                row.status === 'PENDING' &&
                ['DP', 'FULL'].includes(row.kind) &&
                !otherFunds &&
                agreement.amount_matches &&
                (await tx.confirmHeld(row.reservation_id)));
            const next = safe ? 'PAID' : 'PAID_NEEDS_REVIEW';
            await client.query(
              `UPDATE lumora.payments SET status=$2,provider_transaction_id=$3,method=coalesce(method,$4),received_at=$5,
               verified_at=clock_timestamp(),verification_reference=$6 WHERE id=$1`,
              [
                row.id,
                next,
                status.transaction,
                status.method,
                status.receivedAt,
                'midtrans-status-sha256:' + digest,
              ],
            );
            if (!safe) reason = 'REVIEW_REQUIRED';
            action = safe
              ? row.kind === 'FINAL'
                ? 'MIDTRANS_FINAL_PAYMENT_RECEIVED'
                : 'MIDTRANS_PAYMENT_CONFIRMED'
              : 'MIDTRANS_PAYMENT_REVIEW_REQUIRED';
          }
        } else if (
          ['deny', 'cancel', 'expire', 'failure'].includes(status.state) ||
          ['refund', 'partial_refund'].includes(status.state) ||
          (paid && status.fraud !== null && status.fraud !== 'accept')
        ) {
          if (paid) {
            // A real reversal/refund signal is not a stale browser callback.
            // Preserve original money/evidence; quarantine credit for explicit
            // review, never forge a refund ledger entry or release physical stock.
            if (row.status === 'PAID') {
              await client.query(
                "UPDATE lumora.payments SET status='PAID_NEEDS_REVIEW' WHERE id=$1",
                [row.id],
              );
              action = 'MIDTRANS_PAYMENT_REVIEW_REQUIRED';
            }
            reason = 'REVIEW_REQUIRED';
          } else if (['refund', 'partial_refund'].includes(status.state)) {
            outcome = 'AMBIGUOUS';
            reason = 'REVIEW_REQUIRED';
            action = 'MIDTRANS_PAYMENT_REVIEW_REQUIRED';
          } else if (row.status === 'PENDING') {
            const next =
              status.state === 'expire'
                ? 'EXPIRED'
                : status.state === 'cancel'
                  ? 'CANCELLED'
                  : 'FAILED';
            await client.query(
              'UPDATE lumora.payments SET status=$2,provider_transaction_id=$3,method=coalesce(method,$4) WHERE id=$1',
              [row.id, next, status.transaction, status.method],
            );
            action = 'MIDTRANS_PAYMENT_TERMINAL';
            reason = 'PROVIDER_FAILURE';
            // No automatic inventory release: #41 reconciles the whole booking
            // and Snap capability, including any other pending/received money.
          } else {
            outcome = 'IGNORED';
            reason = 'OUT_OF_ORDER';
          }
        } else if (
          row.status === 'PENDING' &&
          ['pending', 'authorize'].includes(status.state) &&
          ['200', '201'].includes(status.code)
        ) {
          reason = 'ATTEMPT_CREATED';
        } else {
          outcome = paid || row.status !== 'PENDING' ? 'IGNORED' : 'AMBIGUOUS';
          reason = outcome === 'IGNORED' ? 'OUT_OF_ORDER' : 'REVIEW_REQUIRED';
        }
        await event(client, row.id, status, outcome, reason, 'status');
        if (action)
          await client.query(
            "INSERT INTO lumora.activity_logs(id,action,object_type,object_id) VALUES($1,$2,'PAYMENT',$3)",
            [randomUUID(), action, row.id],
          );
        return true;
      });
    },
  };
}
