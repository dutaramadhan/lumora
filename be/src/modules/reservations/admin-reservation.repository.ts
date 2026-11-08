import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';

export interface OperationalReservation {
  id: string;
  code: string;
  status: string;
  version: number;
  quantity: number;
  rental_start: string;
  rental_end: string;
  hold_live: boolean;
  hold_expires_at: string | null;
  future: boolean;
  policy_snapshot: { terms_version: string; terms: { cancellation?: string } };
}
export function createAdminReservationRepository(pool: Pool) {
  return {
    async checkSchema() {
      const r = await pool.query(
        "SELECT to_regclass('lumora.reservation_events') IS NOT NULL AND to_regclass('lumora.reservation_command_keys') IS NOT NULL ready",
      );
      if (!r.rows[0]?.ready)
        throw new Error('Admin reservation migration is required');
    },
    async product(id?: string) {
      const r = id
        ? await pool.query(
            'SELECT product_id id FROM lumora.reservations WHERE id=$1',
            [id],
          )
        : await pool.query(
            "SELECT id FROM lumora.products WHERE slug='standing-rotary-premium'",
          );
      if (!r.rows[0]) throw new AuthError(404, 'NOT_FOUND');
      return r.rows[0].id as string;
    },
    async authorize(client: PoolClient, session: AdminSession, owner = false) {
      await client.query('SELECT id FROM lumora.users WHERE id=$1 FOR SHARE', [
        session.user_id,
      ]);
      const actor = (
        await client.query(
          `SELECT u.role,s.csrf_token FROM lumora.users u JOIN lumora.admin_sessions s ON s.user_id=u.id
         WHERE u.id=$1 AND u.is_active AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF s`,
          [session.user_id, session.token_hash],
        )
      ).rows[0];
      if (!actor || actor.csrf_token !== session.csrf_token)
        throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
      if (
        !['ADMIN', 'OWNER'].includes(actor.role) ||
        (owner && actor.role !== 'OWNER')
      )
        throw new AuthError(403, 'ACCESS_DENIED');
    },
  };
}
export function adminReservationQueries(client: PoolClient) {
  const self = {
    async lock(id: string) {
      const r = (
        await client.query<OperationalReservation>(
          `SELECT id,code,status,version,rental_start,rental_end,quantity,policy_snapshot,hold_expires_at,
         (hold_expires_at>clock_timestamp()) hold_live,
         (rental_start>=(clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date) future
         FROM lumora.reservations WHERE id=$1 FOR UPDATE`,
          [id],
        )
      ).rows[0];
      if (!r) throw new AuthError(404, 'NOT_FOUND');
      return r;
    },
    async state(r: OperationalReservation) {
      await client.query(
        'SELECT id FROM lumora.inventory_units WHERE product_id=(SELECT product_id FROM lumora.reservations WHERE id=$1) ORDER BY id FOR UPDATE',
        [r.id],
      );
      const units = (
        await client.query(
          'SELECT unit_id,allocation_state,handed_over_at,returned_at,inspection_cleared_at FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id,id FOR UPDATE',
          [r.id],
        )
      ).rows;
      return {
        id: r.id,
        booking_code: r.code,
        status: r.status,
        version: r.version,
        rental_start: r.rental_start,
        rental_end: r.rental_end,
        quantity: r.quantity,
        terms_version: r.policy_snapshot.terms_version,
        hold_expires_at:
          r.hold_expires_at?.replace(' ', 'T').replace(/\+00(?::00)?$/, 'Z') ??
          null,
        units,
      };
    },
    async replay(actor: string, key: string, request: string) {
      const row = (
        await client.query<{
          request_digest: string;
          result: Record<string, unknown>;
        }>(
          'SELECT request_digest,result FROM lumora.reservation_command_keys WHERE actor_id=$1 AND key_digest=$2 FOR UPDATE',
          [actor, key],
        )
      ).rows[0];
      if (row && row.request_digest !== request)
        throw new AuthError(409, 'IDEMPOTENCY_KEY_REUSED');
      return row?.result;
    },
    async financialConflict(id: string) {
      // No provider calls in this transaction. Unknown/unsettled capabilities and
      // refund/review balances require their owning recovery flow before edits.
      return (
        await client.query(
          `SELECT EXISTS(SELECT 1 FROM lumora.payments WHERE reservation_id=$1 AND
          (status='PAID_NEEDS_REVIEW' OR (source='MIDTRANS' AND status<>'PAID')))
          OR EXISTS(SELECT 1 FROM lumora.payment_refunds f JOIN lumora.payments p ON p.id=f.payment_id WHERE p.reservation_id=$1 AND f.status='PENDING') conflict`,
          [id],
        )
      ).rows[0].conflict as boolean;
    },
    async record(
      session: AdminSession,
      id: string,
      action: string,
      reason: string,
      policy: string,
      before: unknown,
      key: string,
      request: string,
    ) {
      const after = await self.state(await self.lock(id));
      const result = { is_command_receipt: true, reservation: after };
      await client.query(
        'INSERT INTO lumora.reservation_events(id,reservation_id,actor_id,action,reason,policy_reference,before_state,after_state) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [
          randomUUID(),
          id,
          session.user_id,
          action,
          reason,
          policy,
          JSON.stringify(before),
          JSON.stringify(after),
        ],
      );
      await client.query(
        'INSERT INTO lumora.reservation_command_keys(actor_id,key_digest,request_digest,reservation_id,result) VALUES($1,$2,$3,$4,$5)',
        [session.user_id, key, request, id, JSON.stringify(result)],
      );
      await client.query(
        "INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id) VALUES($1,$2,$3,'RESERVATION',$4)",
        [randomUUID(), session.user_id, 'ADMIN_RESERVATION_' + action, id],
      );
      return result;
    },
  };
  return self;
}
