import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError } from '../auth/auth.types.js';
import { createAllocationService } from '../inventory/allocation.service.js';
import type { SnapAttempt, SnapSession } from './midtrans.adapter.js';
import type { MidtransSandboxConfig } from './midtrans.config.js';

const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const iso = (s: string) => s.replace(' ', 'T').replace(/\+00(?::00)?$/, 'Z');
interface Initiation extends SnapAttempt {
  state: string;
  dispatch_id: string | null;
  snap_token: string | null;
  redirect_url: string | null;
  due: boolean;
  active: boolean;
  status: string;
}
export function createSnapRepository(
  pool: Pool,
  access?: (client: PoolClient, reservationId: string) => Promise<void>,
) {
  const allocator = createAllocationService(pool);
  async function locked<T>(
    id: string,
    work: (client: PoolClient, row: Initiation) => Promise<T>,
  ) {
    const parent = (
      await pool.query<{ product_id: string }>(
        'SELECT r.product_id FROM lumora.payments p JOIN lumora.reservations r ON r.id=p.reservation_id WHERE p.id=$1',
        [id],
      )
    ).rows[0];
    if (!parent) throw new AuthError(404, 'NOT_FOUND');
    return allocator.withProduct(parent.product_id, async (tx) => {
      await tx.client.query(
        'SELECT r.id FROM lumora.reservations r JOIN lumora.payments p ON p.reservation_id=r.id WHERE p.id=$1 FOR UPDATE OF r',
        [id],
      );
      const row = (
        await tx.client.query<Initiation>(
          `SELECT p.id,p.kind,p.reservation_id,p.provider_order_id,p.merchant_id,p.amount,p.created_at,p.expires_at,p.status,CASE WHEN p.kind='FINAL' THEN p.created_at ELSE r.created_at END hold_created_at,
        i.state,i.enabled_payments,i.dispatch_id,i.snap_token,i.redirect_url,(i.next_check_at<=clock_timestamp()) due,
        CASE WHEN p.kind='FINAL' THEN lumora.final_payment_eligible(p.id) ELSE (r.status='AWAITING_PAYMENT' AND r.hold_expires_at>clock_timestamp() AND p.status='PENDING'
         AND NOT EXISTS(SELECT 1 FROM lumora.payments other WHERE other.reservation_id=r.id AND other.id<>p.id AND other.verified_at IS NOT NULL)
         AND (SELECT count(*) FROM lumora.reservation_units u WHERE u.reservation_id=r.id AND u.allocation_state='HELD' AND u.handed_over_at IS NULL)=r.quantity) END active
        FROM lumora.payments p JOIN lumora.reservations r ON r.id=p.reservation_id JOIN lumora.payment_initiations i ON i.payment_id=p.id WHERE p.id=$1 FOR UPDATE OF p,i`,
          [id],
        )
      ).rows[0];
      if (!row) throw new AuthError(404, 'NOT_FOUND');
      return work(tx.client, {
        ...row,
        created_at: iso(row.created_at),
        expires_at: iso(row.expires_at),
        hold_created_at: iso(row.hold_created_at),
      });
    });
  }
  async function event(
    client: PoolClient,
    id: string,
    outcome: string,
    reason: string,
    marker: string,
  ) {
    await client.query(
      `INSERT INTO lumora.payment_events(id,payment_id,event_digest,source,outcome,reason_code) VALUES($1,$2,$3,'CREATE',$4,$5) ON CONFLICT(payment_id,event_digest) DO NOTHING`,
      [randomUUID(), id, digest('snap:' + id + ':' + marker), outcome, reason],
    );
  }
  return {
    async checkSchema() {
      const row = (
        await pool.query(
          "SELECT to_regclass('lumora.payment_initiations') IS NOT NULL ready",
        )
      ).rows[0];
      if (!row?.ready)
        throw new Error('Snap initiation schema migration is required');
    },
    async prepare(
      client: PoolClient,
      booking: string,
      kind: 'DP' | 'FULL',
      amount: string,
      expires: string,
      key: string,
      request: string,
      config: MidtransSandboxConfig,
      replayed: boolean,
    ) {
      const existing = (
        await client.query<{
          id: string;
          reservation_id: string;
          request_digest: string;
        }>(
          "SELECT id,reservation_id,request_digest FROM lumora.payments WHERE command_scope='INITIAL_RENTAL_PAYMENT' AND key_digest=$1 FOR UPDATE",
          [key],
        )
      ).rows[0];
      if (existing) {
        if (
          existing.reservation_id !== booking ||
          existing.request_digest !== request
        )
          throw new AuthError(409, 'IDEMPOTENCY_KEY_REUSED');
        return existing.id;
      }
      if (replayed) throw new AuthError(503, 'CHECKOUT_NOT_READY');
      const id = randomUUID();
      await client.query(
        `INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest,provider_order_id,merchant_id,expires_at)
        VALUES($1,$2,'MIDTRANS',$3,$4,'INITIAL_RENTAL_PAYMENT',$5,$6,$7,$8,$9)`,
        [
          id,
          booking,
          kind,
          amount,
          key,
          request,
          `LMR-${kind}-${randomUUID()}`,
          config.merchantId,
          expires,
        ],
      );
      await client.query(
        'INSERT INTO lumora.payment_initiations(payment_id,enabled_payments) VALUES($1,$2)',
        [id, config.methods],
      );
      await event(client, id, 'RECEIVED', 'ATTEMPT_CREATED', 'prepared');
      return id;
    },
    async claim(id: string) {
      return locked(id, async (client, row) => {
        if (row.kind === 'FINAL') await access?.(client, row.reservation_id);
        if (!row.active) throw new AuthError(409, 'PAYMENT_EXPIRED');
        if (row.state === 'READY') return { ...row, claimed: false };
        if (row.state !== 'NEW') return { ...row, claimed: false };
        const dispatch = randomUUID();
        await client.query(
          "UPDATE lumora.payment_initiations SET state='SENDING',dispatch_id=$2,sent_at=clock_timestamp(),next_check_at=clock_timestamp()+interval '30 seconds' WHERE payment_id=$1",
          [id, dispatch],
        );
        return {
          ...row,
          state: 'SENDING',
          dispatch_id: dispatch,
          claimed: true,
        };
      });
    },
    async success(id: string, dispatch: string, session: SnapSession) {
      return locked(id, async (client, row) => {
        if (row.kind === 'FINAL') await access?.(client, row.reservation_id);
        if (
          row.state !== 'SENDING' ||
          row.dispatch_id !== dispatch ||
          !row.active
        ) {
          if (row.state === 'SENDING') {
            await client.query(
              "UPDATE lumora.payment_initiations SET state='UNKNOWN',failure_code='STALE_RESERVATION',snap_token=$2,redirect_url=$3,next_check_at=clock_timestamp() WHERE payment_id=$1",
              [id, session.token, session.redirectUrl],
            );
            await event(
              client,
              id,
              'AMBIGUOUS',
              'REVIEW_REQUIRED',
              'stale-session',
            );
          }
          return false;
        }
        await client.query(
          "UPDATE lumora.payment_initiations SET state='READY',snap_token=$2,redirect_url=$3,next_check_at=NULL WHERE payment_id=$1",
          [id, session.token, session.redirectUrl],
        );
        await event(client, id, 'RECEIVED', 'ATTEMPT_CREATED', 'session-ready');
        await client.query(
          "INSERT INTO lumora.activity_logs(id,action,object_type,object_id) VALUES($1,'SNAP_SESSION_CREATED','PAYMENT',$2)",
          [randomUUID(), id],
        );
        return true;
      });
    },
    async failure(
      id: string,
      dispatch: string,
      kind: 'NOT_SENT' | 'REJECTED' | 'UNKNOWN',
      session?: SnapSession,
    ) {
      return locked(id, async (client, row) => {
        if (row.state !== 'SENDING' || row.dispatch_id !== dispatch) return;
        if (row.kind === 'FINAL') {
          if (kind !== 'UNKNOWN' && row.status === 'PENDING') {
            await client.query(
              "UPDATE lumora.payments SET status='FAILED' WHERE id=$1 AND verified_at IS NULL",
              [id],
            );
            await client.query(
              "UPDATE lumora.payment_initiations SET state='COMPENSATED',failure_code=$2,next_check_at=NULL WHERE payment_id=$1",
              [id, kind],
            );
            await event(
              client,
              id,
              'FAILED',
              'PROVIDER_FAILURE',
              'compensated',
            );
            await client.query(
              "INSERT INTO lumora.activity_logs(id,action,object_type,object_id) VALUES($1,'FINAL_PAYMENT_CREATION_FAILED','PAYMENT',$2)",
              [randomUUID(), id],
            );
            return;
          }
        }
        const safe =
          row.kind !== 'FINAL' && kind !== 'UNKNOWN' && row.status === 'PENDING'
            ? (
                await client.query<{ safe: boolean; expired: boolean }>(
                  `SELECT (r.status='AWAITING_PAYMENT'
          AND NOT EXISTS(SELECT 1 FROM lumora.payments p WHERE p.reservation_id=r.id AND (p.id<>$2 OR p.provider_transaction_id IS NOT NULL OR p.verified_at IS NOT NULL))
          AND NOT EXISTS(SELECT 1 FROM lumora.reservation_units u WHERE u.reservation_id=r.id AND (u.handed_over_at IS NOT NULL OR u.allocation_state<>'HELD'))) safe,
          (r.hold_expires_at<=clock_timestamp()) expired FROM lumora.reservations r WHERE r.id=$1`,
                  [row.reservation_id, id],
                )
              ).rows[0]
            : undefined;
        if (safe?.safe) {
          const status = safe.expired ? 'EXPIRED' : 'CANCELLED';
          await client.query(
            'UPDATE lumora.reservations SET status=$2 WHERE id=$1',
            [row.reservation_id, status],
          );
          await client.query(
            "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1",
            [row.reservation_id],
          );
          await client.query(
            'UPDATE lumora.payments SET status=$2 WHERE id=$1',
            [id, safe.expired ? 'EXPIRED' : 'FAILED'],
          );
          await client.query(
            "UPDATE lumora.payment_initiations SET state='COMPENSATED',failure_code=$2,next_check_at=NULL WHERE payment_id=$1",
            [id, kind],
          );
          await event(client, id, 'FAILED', 'PROVIDER_FAILURE', 'compensated');
          await client.query(
            "INSERT INTO lumora.activity_logs(id,action,object_type,object_id) VALUES($1,'SNAP_CREATION_COMPENSATED','RESERVATION',$2)",
            [randomUUID(), row.reservation_id],
          );
        } else {
          await client.query(
            "UPDATE lumora.payment_initiations SET state='UNKNOWN',failure_code=$2,snap_token=$3,redirect_url=$4,next_check_at=clock_timestamp() WHERE payment_id=$1",
            [id, kind, session?.token ?? null, session?.redirectUrl ?? null],
          );
          await event(client, id, 'AMBIGUOUS', 'PROVIDER_FAILURE', 'unknown');
        }
      });
    },
    async claimObservation(id: string) {
      return locked(id, async (client, row) => {
        if (!['UNKNOWN', 'SENDING'].includes(row.state) || !row.due)
          return null;
        await client.query(
          "UPDATE lumora.payment_initiations SET state='UNKNOWN',next_check_at=clock_timestamp()+interval '60 seconds' WHERE payment_id=$1",
          [id],
        );
        return row;
      });
    },
    async observed(id: string, observation: string) {
      await locked(id, async (client, row) => {
        if (row.state !== 'UNKNOWN') return;
        await client.query(
          'UPDATE lumora.payment_initiations SET last_observation=$2 WHERE payment_id=$1',
          [id, observation],
        );
        await event(
          client,
          id,
          'AMBIGUOUS',
          'REVIEW_REQUIRED',
          'observation:' + observation,
        );
      });
    },
  };
}
