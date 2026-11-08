import type { Pool, PoolClient } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import { fingerprint, instant } from './manual.validation.js';
import { uuid } from '../catalog/business-config.validation.js';
import { readPaymentSummary } from './payment.repository.js';

export const paymentStatuses = [
  'PENDING',
  'PAID',
  'FAILED',
  'EXPIRED',
  'CANCELLED',
  'PAID_NEEDS_REVIEW',
] as const;
const iso = (v: string | null) =>
  v?.replace(' ', 'T').replace(/\+00(?::00)?$/, 'Z') ?? null;
export interface LedgerFilter {
  source: string | null;
  status: string | null;
  code: string | null;
  after: string | null;
}
function cursor(value: string | null, scope: string) {
  if (!value) return null;
  try {
    if (!/^[A-Za-z0-9_-]{1,500}$/.test(value)) throw new Error();
    const row = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (row.scope !== scope) throw new Error();
    return { at: instant(row.at), id: uuid(row.id) };
  } catch {
    throw new AuthError(400, 'INVALID_CURSOR');
  }
}
function next(row: Record<string, unknown> | undefined, scope: string) {
  return row
    ? Buffer.from(
        JSON.stringify({
          at: iso(row.created_at as string),
          id: row.id,
          scope,
        }),
      ).toString('base64url')
    : null;
}
export function createLedgerRepository(pool: Pool) {
  async function read<T>(
    session: AdminSession,
    work: (c: PoolClient) => Promise<T>,
  ) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await c.query('SELECT id FROM lumora.users WHERE id=$1 FOR SHARE', [
        session.user_id,
      ]);
      const row = (
        await c.query(
          `SELECT u.role,s.csrf_token FROM lumora.users u JOIN lumora.admin_sessions s ON s.user_id=u.id WHERE u.id=$1 AND u.is_active AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF s`,
          [session.user_id, session.token_hash],
        )
      ).rows[0];
      if (!row || row.csrf_token !== session.csrf_token)
        throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
      if (!['OWNER', 'ADMIN'].includes(row.role))
        throw new AuthError(403, 'ACCESS_DENIED');
      const value = await work(c);
      await c.query('COMMIT');
      return value;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }
  async function booking(c: PoolClient, id: string) {
    const b = (
      await c.query(
        'SELECT id,code,status,rental_start,rental_end,quantity FROM lumora.reservations WHERE id=$1',
        [id],
      )
    ).rows[0];
    if (!b) throw new AuthError(404, 'NOT_FOUND');
    return { reservation: b, balance: await readPaymentSummary(c, id) };
  }
  const columns = `p.id,p.reservation_id,p.source,p.kind,p.status,p.amount,p.currency,p.provider_order_id,p.reference,p.method,p.created_by,p.created_at,p.received_at,p.verified_at,p.expires_at,p.evidence_id,p.receipt_reason`;
  const payment = (row: Record<string, unknown>) => ({
    ...row,
    created_at: iso(row.created_at as string),
    received_at: iso(row.received_at as string | null),
    verified_at: iso(row.verified_at as string | null),
    expires_at: iso(row.expires_at as string | null),
  });
  return {
    list: (session: AdminSession, f: LedgerFilter) =>
      read(session, async (c) => {
        const scope = fingerprint({
            source: f.source,
            status: f.status,
            code: f.code,
          }),
          after = cursor(f.after, scope);
        const rows = (
          await c.query(
            `SELECT ${columns},r.code booking_code FROM lumora.payments p JOIN lumora.reservations r ON r.id=p.reservation_id
        WHERE ($1::text IS NULL OR p.source=$1) AND ($2::text IS NULL OR p.status=$2) AND ($3::text IS NULL OR r.code=$3)
        AND ($4::timestamptz IS NULL OR (p.created_at,p.id)<($4::timestamptz,$5::uuid)) ORDER BY p.created_at DESC,p.id DESC LIMIT 26`,
            [f.source, f.status, f.code, after?.at ?? null, after?.id ?? null],
          )
        ).rows;
        return {
          items: rows.slice(0, 25).map(payment),
          next_cursor: rows.length > 25 ? next(rows[24], scope) : null,
        };
      }),
    booking: (session: AdminSession, code: string) =>
      read(session, async (c) => {
        const row = (
          await c.query('SELECT id FROM lumora.reservations WHERE code=$1', [
            code,
          ])
        ).rows[0];
        if (!row) throw new AuthError(404, 'NOT_FOUND');
        return booking(c, row.id);
      }),
    detail: (
      session: AdminSession,
      id: string,
      events: string | null,
      refunds: string | null,
    ) =>
      read(session, async (c) => {
        const p = (
          await c.query(
            `SELECT ${columns} FROM lumora.payments p WHERE p.id=$1`,
            [id],
          )
        ).rows[0];
        if (!p) throw new AuthError(404, 'NOT_FOUND');
        const eventScope = 'events:' + id,
          refundScope = 'refunds:' + id,
          e = cursor(events, eventScope),
          f = cursor(refunds, refundScope);
        const erows = (
          await c.query(
            `SELECT id,source,outcome,reason_code,provider_status,status_code,fraud_status,actor_id,created_at FROM lumora.payment_events
        WHERE payment_id=$1 AND ($2::timestamptz IS NULL OR (created_at,id)<($2::timestamptz,$3::uuid)) ORDER BY created_at DESC,id DESC LIMIT 51`,
            [id, e?.at ?? null, e?.id ?? null],
          )
        ).rows;
        const frows = (
          await c.query(
            `SELECT id,payment_id,amount,source,status,reason,method,reference,verification_reference,evidence_id,verification_evidence_id,requested_by,approved_by,verified_by,created_at,refunded_at,verified_at FROM lumora.payment_refunds
        WHERE payment_id=$1 AND ($2::timestamptz IS NULL OR (created_at,id)<($2::timestamptz,$3::uuid)) ORDER BY created_at DESC,id DESC LIMIT 26`,
            [id, f?.at ?? null, f?.id ?? null],
          )
        ).rows;
        return {
          payment: payment(p),
          ...(await booking(c, p.reservation_id)),
          events: {
            items: erows
              .slice(0, 50)
              .map((r) => ({ ...r, created_at: iso(r.created_at) })),
            next_cursor: erows.length > 50 ? next(erows[49], eventScope) : null,
          },
          refunds: {
            items: frows.slice(0, 25).map((r) => ({
              ...r,
              created_at: iso(r.created_at),
              refunded_at: iso(r.refunded_at),
              verified_at: iso(r.verified_at),
            })),
            next_cursor:
              frows.length > 25 ? next(frows[24], refundScope) : null,
          },
        };
      }),
  };
}
