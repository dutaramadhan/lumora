import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import type { BookingContext } from '../reservations/booking.types.js';
import { createAllocationService } from '../inventory/allocation.service.js';
import type { MidtransSandboxConfig } from './midtrans.config.js';

export type FinalActor =
  | { kind: 'ADMIN'; session: AdminSession }
  | { kind: 'CUSTOMER'; session: BookingContext };
export interface FinalScheduleFixture {
  purpose: 'SYNTHETIC';
  deadline: string;
  attempt_minutes: number;
}
const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
export async function authorizeFinal(
  client: PoolClient,
  actor: FinalActor,
  id: string,
) {
  if (actor.kind === 'CUSTOMER') {
    if (actor.session.reservation_id !== id)
      throw new AuthError(404, 'NOT_FOUND');
    const row = (
      await client.query(
        'SELECT reservation_id,csrf_token,revoked_at,(expires_at>clock_timestamp()) live FROM lumora.booking_sessions WHERE token_hash=$1 FOR SHARE',
        [actor.session.token_hash],
      )
    ).rows[0];
    if (
      !row ||
      row.revoked_at !== null ||
      !row.live ||
      row.csrf_token !== actor.session.csrf_token
    )
      throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
    if (row.reservation_id !== id) throw new AuthError(404, 'NOT_FOUND');
  } else {
    await client.query('SELECT id FROM lumora.users WHERE id=$1 FOR SHARE', [
      actor.session.user_id,
    ]);
    const row = (
      await client.query(
        `SELECT u.role,s.csrf_token FROM lumora.admin_sessions s JOIN lumora.users u ON u.id=s.user_id WHERE s.token_hash=$1 AND u.id=$2 AND u.is_active AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF s`,
        [actor.session.token_hash, actor.session.user_id],
      )
    ).rows[0];
    if (!row || row.csrf_token !== actor.session.csrf_token)
      throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
    if (!['ADMIN', 'OWNER'].includes(row.role))
      throw new AuthError(403, 'ACCESS_DENIED');
  }
}
export function createFinalRepository(
  pool: Pool,
  config: MidtransSandboxConfig,
) {
  const allocator = createAllocationService(pool);
  return {
    async checkSchema() {
      if (
        !(
          await pool.query(
            "SELECT to_regprocedure('lumora.final_payment_eligible(uuid)') ready",
          )
        ).rows[0].ready
      )
        throw new Error('Final payment migration required');
    },
    async prepare(
      actor: FinalActor,
      id: string,
      key: string,
      schedule?: FinalScheduleFixture,
    ) {
      if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))
        throw new AuthError(404, 'NOT_FOUND');
      if (actor.kind === 'CUSTOMER' && actor.session.reservation_id !== id)
        throw new AuthError(404, 'NOT_FOUND');
      const parent = (
        await pool.query(
          'SELECT product_id FROM lumora.reservations WHERE id=$1',
          [id],
        )
      ).rows[0];
      if (!parent) throw new AuthError(404, 'NOT_FOUND');
      return allocator.withProduct(parent.product_id, async ({ client }) => {
        await authorizeFinal(client, actor, id);
        const reservation = (
          await client.query(
            'SELECT status FROM lumora.reservations WHERE id=$1 FOR UPDATE',
            [id],
          )
        ).rows[0];
        if (
          !schedule ||
          schedule.purpose !== 'SYNTHETIC' ||
          process.env.NODE_ENV === 'production'
        )
          throw new AuthError(503, 'FINAL_PAYMENT_NOT_READY');
        if (
          !Number.isInteger(schedule.attempt_minutes) ||
          schedule.attempt_minutes < 6 ||
          schedule.attempt_minutes > 30 ||
          !Number.isFinite(Date.parse(schedule.deadline)) ||
          new Date(schedule.deadline).toISOString() !== schedule.deadline
        )
          throw new AuthError(503, 'FINAL_PAYMENT_NOT_READY');
        if (reservation.status !== 'CONFIRMED')
          throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
        await client.query(
          'SELECT id FROM lumora.payments WHERE reservation_id=$1 ORDER BY id FOR UPDATE',
          [id],
        );
        const totals = (
          await client.query(
            'SELECT net_paid::text,outstanding::text,review_attempts::text FROM lumora.reservation_payment_totals WHERE reservation_id=$1',
            [id],
          )
        ).rows[0];
        if (totals.review_attempts !== '0')
          throw new AuthError(409, 'PAYMENT_REVIEW_REQUIRED');
        if (BigInt(totals.outstanding) === 0n)
          throw new AuthError(409, 'NO_BALANCE_DUE');
        if (BigInt(totals.net_paid) <= 0n)
          throw new AuthError(409, 'INITIAL_PAYMENT_REQUIRED');
        const keyHash = digest(key),
          request = digest('final:' + id);
        const existing = (
          await client.query(
            "SELECT id,reservation_id,request_digest,status FROM lumora.payments WHERE command_scope='FINAL_RENTAL_PAYMENT' AND key_digest=$1",
            [keyHash],
          )
        ).rows[0];
        if (existing) {
          if (
            existing.reservation_id !== id ||
            existing.request_digest !== request
          )
            throw new AuthError(409, 'IDEMPOTENCY_KEY_REUSED');
          if (existing.status !== 'PENDING')
            throw new AuthError(409, 'PAYMENT_ATTEMPT_CLOSED');
          if (
            !(
              await client.query(
                'SELECT lumora.final_payment_eligible($1) safe',
                [existing.id],
              )
            ).rows[0].safe
          )
            throw new AuthError(409, 'PAYMENT_BALANCE_CHANGED');
          return { paymentId: existing.id as string, replayed: true };
        }
        const blocked = (
          await client.query(
            `SELECT EXISTS(SELECT 1 FROM lumora.payments p LEFT JOIN lumora.payment_initiations i ON i.payment_id=p.id WHERE p.reservation_id=$1 AND p.verified_at IS NULL
       AND (p.status='PENDING' OR (p.source='MIDTRANS' AND i.state IS DISTINCT FROM 'COMPENSATED')))
       OR EXISTS(SELECT 1 FROM lumora.payment_refunds f JOIN lumora.payments p ON p.id=f.payment_id WHERE p.reservation_id=$1 AND f.status='PENDING') blocked`,
            [id],
          )
        ).rows[0].blocked;
        if (blocked)
          throw new AuthError(409, 'PAYMENT_RECONCILIATION_REQUIRED');
        const instant = (
          await client.query(
            "SELECT date_trunc('second',clock_timestamp()) now",
          )
        ).rows[0].now as string;
        const start = Date.parse(instant),
          minutes = Math.min(
            schedule.attempt_minutes,
            Math.floor((Date.parse(schedule.deadline) - start) / 60000),
          );
        if (minutes < 6) throw new AuthError(503, 'FINAL_PAYMENT_NOT_READY');
        const paymentId = randomUUID();
        await client.query(
          `INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest,provider_order_id,merchant_id,created_at,expires_at)
      VALUES($1,$2,'MIDTRANS','FINAL',$3,'FINAL_RENTAL_PAYMENT',$4,$5,$6,$7,$8,$9)`,
          [
            paymentId,
            id,
            totals.outstanding,
            keyHash,
            request,
            'LMR-FINAL-' + randomUUID(),
            config.merchantId,
            new Date(start).toISOString(),
            new Date(start + minutes * 60000).toISOString(),
          ],
        );
        await client.query(
          'INSERT INTO lumora.payment_initiations(payment_id,enabled_payments,balance_snapshot,final_deadline) VALUES($1,$2,lumora.final_balance_basis($3,$1),$4)',
          [paymentId, config.methods, id, schedule.deadline],
        );
        await client.query(
          "INSERT INTO lumora.payment_events(id,payment_id,event_digest,source,outcome,reason_code) VALUES($1,$2,$3,'CREATE','RECEIVED','ATTEMPT_CREATED')",
          [randomUUID(), paymentId, digest('final-prepared:' + paymentId)],
        );
        await client.query(
          "INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id) VALUES($1,$2,'FINAL_PAYMENT_REQUESTED','PAYMENT',$3)",
          [
            randomUUID(),
            actor.kind === 'ADMIN' ? actor.session.user_id : null,
            paymentId,
          ],
        );
        return { paymentId, replayed: false };
      });
    },
  };
}
