import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  createAllocationService,
  type AllocationTransaction,
} from '../inventory/allocation.service.js';

export interface ReconciliationJob {
  reservation_id: string;
  lease_token: string;
  attempts: number;
}
export interface ReconciliationPayment {
  id: string;
  source: string;
  status: string;
  verified_at: string | null;
  provider_order_id: string | null;
  merchant_id: string | null;
  amount: string;
  provider_transaction_id: string | null;
  state: string | null;
  dispatch_id: string | null;
  snap_token: string | null;
}
export interface ReleaseProof {
  payment: ReconciliationPayment;
  stopped: boolean;
}
export type ReconciliationReason =
  | 'RELEASED'
  | 'CONFIRMED'
  | 'VERIFIED_FUNDS'
  | 'PROVIDER_UNAVAILABLE'
  | 'MISMATCH'
  | 'UNKNOWN_SESSION'
  | 'PENDING'
  | 'LOCAL_FAILURE'
  | 'ATTEMPTS_EXHAUSTED'
  | 'PHYSICAL_HISTORY'
  | 'UNSUPPORTED_METHOD'
  | 'CHANGED'
  | 'ACTIVE_HOLD'
  | 'NO_WORK';
export const retryDelay = (attempt: number) =>
  Math.min(1800, 30 * 2 ** Math.max(0, attempt - 1));

export function createReconciliationRepository(
  pool: Pool,
  allocator = createAllocationService(pool),
) {
  const audit = async (client: PoolClient, id: string, action: string) => {
    await client.query(
      "INSERT INTO lumora.activity_logs(id,action,object_type,object_id) VALUES($1,$2,'RESERVATION',$3)",
      [randomUUID(), action, id],
    );
  };
  async function locked<T>(
    job: ReconciliationJob,
    work: (
      tx: AllocationTransaction,
      reservation: { id: string; status: string; expired: boolean },
      payments: ReconciliationPayment[],
    ) => Promise<T>,
  ) {
    const parent = (
      await pool.query(
        'SELECT product_id FROM lumora.reservations WHERE id=$1',
        [job.reservation_id],
      )
    ).rows[0];
    if (!parent) return null;
    return allocator.withProduct(parent.product_id, async (tx) => {
      const reservation = (
        await tx.client.query(
          'SELECT id,status,(hold_expires_at<=clock_timestamp()) expired FROM lumora.reservations WHERE id=$1 FOR UPDATE',
          [job.reservation_id],
        )
      ).rows[0];
      await tx.client.query(
        'SELECT id FROM lumora.inventory_units WHERE product_id=$1 ORDER BY id FOR UPDATE',
        [parent.product_id],
      );
      await tx.client.query(
        'SELECT id FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id,id FOR UPDATE',
        [job.reservation_id],
      );
      await tx.client.query(
        'SELECT id FROM lumora.payments WHERE reservation_id=$1 ORDER BY id FOR UPDATE',
        [job.reservation_id],
      );
      const payments = (
        await tx.client.query<ReconciliationPayment>(
          `SELECT p.id,p.source,p.status,p.verified_at,p.provider_order_id,p.provider_transaction_id,p.merchant_id,p.amount,
       i.state,i.dispatch_id,i.snap_token FROM lumora.payments p LEFT JOIN lumora.payment_initiations i ON i.payment_id=p.id WHERE p.reservation_id=$1 ORDER BY p.id`,
          [job.reservation_id],
        )
      ).rows;
      const valid = (
        await tx.client.query(
          "SELECT reservation_id FROM lumora.payment_reconciliation_tasks WHERE reservation_id=$1 AND state='RUNNING' AND lease_token=$2 AND lease_until>clock_timestamp() FOR UPDATE",
          [job.reservation_id, job.lease_token],
        )
      ).rowCount;
      if (!valid) return null;
      return work(tx, reservation, payments);
    });
  }
  async function finish(
    client: PoolClient,
    job: ReconciliationJob,
    state: 'WAITING' | 'DONE' | 'REVIEW',
    reason: ReconciliationReason,
  ) {
    const final = state === 'WAITING' && job.attempts >= 8 ? 'REVIEW' : state;
    await client.query(
      `UPDATE lumora.payment_reconciliation_tasks SET state=$3,last_reason=$4,
     next_run_at=CASE WHEN $3='WAITING' THEN clock_timestamp()+make_interval(secs=>$5) ELSE NULL END,
     lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE reservation_id=$1 AND lease_token=$2`,
      [
        job.reservation_id,
        job.lease_token,
        final,
        reason,
        retryDelay(job.attempts),
      ],
    );
    await audit(
      client,
      job.reservation_id,
      'PAYMENT_RECONCILIATION_' + final + '_' + reason,
    );
  }
  return {
    async checkSchema() {
      if (
        !(
          await pool.query(
            "SELECT to_regclass('lumora.payment_reconciliation_tasks') ready",
          )
        ).rows[0].ready
      )
        throw new Error('Reconciliation migration required');
    },
    async discover() {
      await pool.query(`INSERT INTO lumora.payment_reconciliation_tasks(reservation_id)
       SELECT r.id FROM lumora.reservations r WHERE NOT EXISTS(SELECT 1 FROM lumora.payment_reconciliation_tasks t WHERE t.reservation_id=r.id)
       AND ((r.status='AWAITING_PAYMENT' AND r.hold_expires_at<=clock_timestamp())
       OR EXISTS(SELECT 1 FROM lumora.payments p LEFT JOIN lumora.payment_initiations i ON i.payment_id=p.id WHERE p.reservation_id=r.id AND p.source='MIDTRANS' AND p.kind IN ('DP','FULL') AND p.status='PENDING'
         AND (p.expires_at<=clock_timestamp() OR (i.state IN ('SENDING','UNKNOWN') AND i.next_check_at<=clock_timestamp()))))
       ORDER BY r.hold_expires_at,r.id LIMIT 100 ON CONFLICT(reservation_id) DO NOTHING`);
    },
    async claim(): Promise<ReconciliationJob | null> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const exhausted = await client.query(
          "UPDATE lumora.payment_reconciliation_tasks SET state='REVIEW',last_reason='ATTEMPTS_EXHAUSTED',lease_token=NULL,lease_until=NULL,next_run_at=NULL,updated_at=clock_timestamp() WHERE state='RUNNING' AND lease_until<=clock_timestamp() AND attempts>=8 RETURNING reservation_id",
        );
        for (const row of exhausted.rows)
          await audit(
            client,
            row.reservation_id,
            'PAYMENT_RECONCILIATION_REVIEW_ATTEMPTS_EXHAUSTED',
          );
        const row = (
          await client.query(`SELECT reservation_id,attempts FROM lumora.payment_reconciliation_tasks WHERE attempts<8 AND
         ((state='WAITING' AND next_run_at<=clock_timestamp()) OR (state='RUNNING' AND lease_until<=clock_timestamp()))
         ORDER BY coalesce(next_run_at,lease_until),reservation_id FOR UPDATE SKIP LOCKED LIMIT 1`)
        ).rows[0];
        if (!row) {
          await client.query('COMMIT');
          return null;
        }
        const token = randomUUID();
        await client.query(
          "UPDATE lumora.payment_reconciliation_tasks SET state='RUNNING',attempts=attempts+1,next_run_at=NULL,lease_token=$2,lease_until=clock_timestamp()+interval '120 seconds',updated_at=clock_timestamp() WHERE reservation_id=$1",
          [row.reservation_id, token],
        );
        await audit(
          client,
          row.reservation_id,
          'PAYMENT_RECONCILIATION_STARTED',
        );
        await client.query('COMMIT');
        return {
          reservation_id: row.reservation_id,
          lease_token: token,
          attempts: row.attempts + 1,
        };
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    snapshot: (job: ReconciliationJob) =>
      locked(job, async (_tx, reservation, payments) => ({
        reservation,
        payments,
      })),
    async complete(
      job: ReconciliationJob,
      state: 'WAITING' | 'DONE' | 'REVIEW',
      reason: ReconciliationReason,
    ) {
      return locked(job, async ({ client }) => {
        await finish(client, job, state, reason);
      });
    },
    async release(job: ReconciliationJob, proofs: ReleaseProof[]) {
      return locked(job, async (tx, reservation, payments) => {
        if (payments.some((p) => p.verified_at !== null)) {
          await finish(tx.client, job, 'REVIEW', 'VERIFIED_FUNDS');
          return;
        }
        if (reservation.status !== 'AWAITING_PAYMENT') {
          await finish(tx.client, job, 'DONE', 'NO_WORK');
          return;
        }
        if (!reservation.expired) {
          await finish(tx.client, job, 'WAITING', 'ACTIVE_HOLD');
          return;
        }
        const safe =
          payments.length === proofs.length &&
          payments.every((p) => {
            const proof = proofs.find(
              (candidate) => candidate.payment.id === p.id,
            );
            if (!proof?.stopped || p.source !== 'MIDTRANS') return false;
            const before = proof.payment;
            return (
              p.provider_order_id === before.provider_order_id &&
              p.merchant_id === before.merchant_id &&
              p.amount === before.amount &&
              p.state === before.state &&
              p.dispatch_id === before.dispatch_id &&
              p.snap_token === before.snap_token &&
              (before.provider_transaction_id === null ||
                before.provider_transaction_id === p.provider_transaction_id)
            );
          });
        if (!safe) {
          await finish(tx.client, job, 'WAITING', 'CHANGED');
          return;
        }
        if (!(await tx.releaseExpiredHold(job.reservation_id))) {
          await finish(tx.client, job, 'REVIEW', 'PHYSICAL_HISTORY');
          return;
        }
        for (const p of payments) {
          if (p.status === 'PENDING')
            await tx.client.query(
              "UPDATE lumora.payments SET status='EXPIRED' WHERE id=$1 AND verified_at IS NULL",
              [p.id],
            );
          await tx.client.query(
            "INSERT INTO lumora.payment_events(id,payment_id,event_digest,source,outcome,reason_code) VALUES($1,$2,$3,'RECONCILIATION','VERIFIED','PROVIDER_FAILURE') ON CONFLICT(payment_id,event_digest) DO NOTHING",
            [
              randomUUID(),
              p.id,
              createHash('sha256')
                .update('reconciled-release:' + p.id)
                .digest('hex'),
            ],
          );
        }
        await audit(
          tx.client,
          job.reservation_id,
          'HOLD_EXPIRED_AFTER_RECONCILIATION',
        );
        await finish(tx.client, job, 'DONE', 'RELEASED');
      });
    },
  };
}
