import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError } from '../auth/auth.types.js';
import type { BookingContext } from './booking.types.js';
const iso = (value: string | null) =>
  value === null ? null : value.replace(' ', 'T').replace(/\+00(?::00)?$/, 'Z');

export function createBookingRepository(pool: Pool) {
  async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  async function consume(bucket: string, limit: number) {
    const row = (
      await pool.query<{ attempts: number }>(
        `INSERT INTO lumora.booking_lookup_limits(bucket_hash,window_started_at,attempts)
      VALUES($1,statement_timestamp(),1) ON CONFLICT(bucket_hash) DO UPDATE SET
      attempts=CASE WHEN lumora.booking_lookup_limits.window_started_at<=statement_timestamp()-interval '15 minutes' THEN 1 ELSE LEAST(lumora.booking_lookup_limits.attempts+1,$2+1) END,
      window_started_at=CASE WHEN lumora.booking_lookup_limits.window_started_at<=statement_timestamp()-interval '15 minutes' THEN statement_timestamp() ELSE lumora.booking_lookup_limits.window_started_at END
      RETURNING attempts`,
        [bucket, limit],
      )
    ).rows[0];
    return !!row && row.attempts <= limit;
  }
  async function context(client: Pool | PoolClient, hash: string) {
    const row = (
      await client.query<BookingContext>(
        'SELECT token_hash,reservation_id,csrf_token,expires_at FROM lumora.booking_sessions WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp()',
        [hash],
      )
    ).rows[0];
    if (!row) throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
    return { ...row, expires_at: iso(row.expires_at)! };
  }
  async function authorize(
    client: PoolClient,
    session: BookingContext,
    id: string,
  ) {
    await client.query(
      'SELECT token_hash FROM lumora.booking_sessions WHERE token_hash=$1 FOR SHARE',
      [session.token_hash],
    );
    const current = await context(client, session.token_hash);
    if (current.reservation_id !== id) throw new AuthError(404, 'NOT_FOUND');
    return current;
  }
  async function projection(client: PoolClient, id: string) {
    const row = (
      await client.query<{
        id: string;
        code: string;
        status: string;
        rental_start: string;
        rental_end: string;
        quantity: number;
        hold_expires_at: string | null;
        slug: string;
        pricing_snapshot: {
          schema_version: number;
          rental_total: string;
          dp_due: string;
          deposit_expected: string;
          package?: {
            id: string;
            revision_id: string;
            name: string;
            items: { name: string; quantity: number }[];
          };
        };
        server_time: string;
        rental_payments: Record<string, unknown>;
      }>(
        `SELECT r.id,r.code,r.status,r.rental_start,r.rental_end,r.quantity,r.hold_expires_at,p.slug,r.pricing_snapshot,clock_timestamp()::text server_time,
        jsonb_build_object('currency','IDR','net_paid',t.net_paid::text,'outstanding',t.outstanding::text,'verified_refunds',t.verified_refunds::text,'unresolved_received_funds',t.unresolved_received_funds::text,'overpaid',t.overpaid::text,'state',t.aggregate_payment_state,'pending_attempts',t.pending_attempts::text,'review_attempts',t.review_attempts::text,
        'attempts',coalesce((SELECT jsonb_agg(a) FROM (SELECT id,kind,status,amount::text,CASE WHEN expires_at IS NULL THEN NULL ELSE to_char(expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') END expires_at FROM lumora.payments WHERE reservation_id=r.id ORDER BY created_at DESC,id DESC LIMIT 10) a),'[]'::jsonb)) rental_payments
        FROM lumora.reservations r JOIN lumora.products p ON p.id=r.product_id JOIN lumora.reservation_payment_totals t ON t.reservation_id=r.id WHERE r.id=$1`,
        [id],
      )
    ).rows[0];
    if (!row) throw new AuthError(404, 'NOT_FOUND');
    return {
      reservation_id: row.id,
      booking_code: row.code,
      status: row.status,
      rental_start: row.rental_start,
      rental_end: row.rental_end,
      quantity: row.quantity,
      hold_expires_at: iso(row.hold_expires_at),
      server_time: iso(row.server_time),
      rental_payments: row.rental_payments,
      product: { slug: row.slug },
      ...(row.pricing_snapshot.schema_version === 2 &&
        row.pricing_snapshot.package && {
          package: row.pricing_snapshot.package,
        }),
      agreement_price: {
        currency: 'IDR',
        rental_total: row.pricing_snapshot.rental_total,
        dp_due: row.pricing_snapshot.dp_due,
        deposit_expected: row.pricing_snapshot.deposit_expected,
        is_original_agreement: true,
      },
      financials: {
        available: false,
        net_paid: null,
        outstanding: null,
        deposit_collected: null,
        deposit_used: null,
        deposit_refunded: null,
      },
    };
  }
  const audit = (client: PoolClient, action: string, id: string) =>
    client.query(
      "INSERT INTO lumora.activity_logs(id,action,object_type,object_id) VALUES($1,$2,'RESERVATION',$3)",
      [randomUUID(), action, id],
    );
  return {
    async checkSchema() {
      const row = (
        await pool.query(
          "SELECT to_regclass('lumora.booking_sessions') IS NOT NULL AND to_regclass('lumora.booking_lookup_limits') IS NOT NULL AND to_regclass('lumora.reservation_payment_totals') IS NOT NULL AS ready",
        )
      ).rows[0];
      if (!row?.ready)
        throw new Error('Booking access schema migration is required');
    },
    consumeSource: (bucket: string) => consume(bucket, 20),
    consumeCode: (bucket: string) => consume(bucket, 5),
    authenticate: (hash: string) => context(pool, hash),
    // Follow-up commands call this inside their own ordered transaction, after
    // domain locks. Middleware authentication alone is not a mutation authority.
    authorize,
    async lookup(
      code: string,
      phone: string,
      hash: string,
      csrf: string,
      oldHash: string | null,
    ) {
      return transaction(async (client) => {
        // Immutable booking-time phone, never a subsequently edited profile.
        // Parent key lock precedes session writes, compatible with future commands.
        const match = (
          await client.query<{ id: string }>(
            'SELECT id FROM lumora.reservations WHERE code=$1 AND customer_whatsapp_snapshot=$2 FOR KEY SHARE',
            [code, phone],
          )
        ).rows[0];
        if (!match) throw new AuthError(404, 'NOT_FOUND');
        if (oldHash)
          await client.query(
            'UPDATE lumora.booking_sessions SET revoked_at=clock_timestamp() WHERE token_hash=$1 AND revoked_at IS NULL',
            [oldHash],
          );
        const session = (
          await client.query<BookingContext>(
            `WITH instant AS (SELECT clock_timestamp() stamp) INSERT INTO lumora.booking_sessions(token_hash,reservation_id,csrf_token,created_at,expires_at)
          SELECT $1,$2,$3,stamp,stamp+interval '15 minutes' FROM instant RETURNING token_hash,reservation_id,csrf_token,expires_at`,
            [hash, match.id, csrf],
          )
        ).rows[0]!;
        const booking = await projection(client, match.id);
        await audit(client, 'BOOKING_ACCESS_GRANTED', match.id);
        return {
          ...booking,
          csrf_token: session.csrf_token,
          context_expires_at: iso(session.expires_at),
        };
      });
    },
    async read(session: BookingContext, id: string) {
      return transaction(async (client) => {
        const current = await authorize(client, session, id);
        return {
          ...(await projection(client, id)),
          csrf_token: current.csrf_token,
          context_expires_at: current.expires_at,
        };
      });
    },
    async logout(session: BookingContext) {
      return transaction(async (client) => {
        await client.query(
          'SELECT token_hash FROM lumora.booking_sessions WHERE token_hash=$1 FOR UPDATE',
          [session.token_hash],
        );
        const current = await context(client, session.token_hash);
        await client.query(
          'UPDATE lumora.booking_sessions SET revoked_at=clock_timestamp() WHERE token_hash=$1',
          [session.token_hash],
        );
        await audit(client, 'BOOKING_ACCESS_REVOKED', current.reservation_id);
      });
    },
  };
}
