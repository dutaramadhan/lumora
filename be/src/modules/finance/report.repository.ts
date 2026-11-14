import type { Pool, PoolClient } from 'pg';
import type { AdminSession } from '../auth/auth.types.js';
import { createAdminReservationRepository } from '../reservations/admin-reservation.repository.js';

// Only confirmed agreements contribute rental receivables. Retain held deposits,
// review money, and assessed damage independently of reservation status.
const balances = `
 SELECT r.id,r.code,r.status,r.created_at,
 CASE WHEN r.status IN ('CONFIRMED','PREPARING','READY','ON_RENT','RETURNED','COMPLETED')
   THEN p.outstanding ELSE 0 END rental_outstanding,
 p.pending_attempts,p.review_attempts,p.unresolved_received_funds,
 coalesce(d.held,0) deposit_held,coalesce(d.damage_outstanding,0) damage_outstanding
 FROM lumora.reservations r
 JOIN lumora.reservation_payment_totals p ON p.reservation_id=r.id
 LEFT JOIN lumora.deposit_totals d ON d.reservation_id=r.id`;

export function createReportRepository(pool: Pool) {
  const authority = createAdminReservationRepository(pool);
  async function read<T>(
    session: AdminSession,
    work: (client: PoolClient) => Promise<T>,
  ) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await authority.authorize(client, session, true);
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
  return {
    summary(session: AdminSession, start: string, end: string) {
      return read(session, async (c) => {
        const {
          rows: [cash],
        } = await c.query(
          `
          WITH bounds AS (
            SELECT $1::date::timestamp AT TIME ZONE 'Asia/Jakarta' lo,
                   $2::date::timestamp AT TIME ZONE 'Asia/Jakarta' hi
          ), receipts AS (
            SELECT coalesce(sum(amount) FILTER (WHERE status='PAID'),0) rental_received,
                   coalesce(sum(amount) FILTER (WHERE status='PAID_NEEDS_REVIEW'),0) review_received
            FROM lumora.payments,bounds WHERE received_at>=lo AND received_at<hi
          ), refunds AS (
            SELECT coalesce(sum(f.amount) FILTER (WHERE p.status='PAID'),0) rental_refunded,
                   coalesce(sum(f.amount) FILTER (WHERE p.status='PAID_NEEDS_REVIEW'),0) review_refunded
            FROM lumora.payment_refunds f JOIN lumora.payments p ON p.id=f.payment_id CROSS JOIN bounds
            WHERE f.status='VERIFIED' AND f.refunded_at>=lo AND f.refunded_at<hi
          ), deposits AS (
            SELECT coalesce(sum(amount) FILTER (WHERE movement_type='COLLECTED'),0) deposit_collected,
                   coalesce(sum(amount) FILTER (WHERE movement_type='USED'),0) deposit_used,
                   coalesce(sum(amount) FILTER (WHERE movement_type='REFUNDED'),0) deposit_refunded
            FROM lumora.deposit_movements,bounds WHERE occurred_at>=lo AND occurred_at<hi
          ), damage AS (
            SELECT coalesce(sum(amount),0) damage_received FROM lumora.damage_receipts,bounds
            WHERE occurred_at>=lo AND occurred_at<hi
          ), expenses AS (
            SELECT coalesce(sum(amount),0) expenses FROM lumora.expenses,bounds
            WHERE spent_at>=lo AND spent_at<hi
          )
          SELECT rental_received::text,rental_refunded::text,(rental_received-rental_refunded)::text net_rental_cash,
                 review_received::text,review_refunded::text,deposit_collected::text,deposit_used::text,
                 deposit_refunded::text,damage_received::text,expenses::text,
                 (rental_received-rental_refunded+damage_received-expenses)::text operational_cash_surplus
          FROM receipts,refunds,deposits,damage,expenses`,
          [start, end],
        );
        const {
          rows: [current],
        } = await c.query(`
          SELECT coalesce(sum(rental_outstanding),0)::text rental_outstanding,
                 coalesce(sum(damage_outstanding),0)::text damage_outstanding,
                 coalesce(sum(deposit_held),0)::text deposit_held,
                 coalesce(sum(unresolved_received_funds),0)::text unresolved_received_funds,
                 coalesce(sum(pending_attempts),0)::text pending_attempts,
                 coalesce(sum(review_attempts),0)::text review_attempts
          FROM (${balances}) b`);
        return {
          period: { start, end, timezone: 'Asia/Jakarta' },
          currency: 'IDR',
          cash,
          current,
        };
      });
    },
    outstanding(
      session: AdminSession,
      after: { at: string; id: string } | null,
    ) {
      return read(session, async (c) => {
        const { rows } = await c.query(
          `
          SELECT id,code,status,created_at,rental_outstanding::text,damage_outstanding::text,
                 deposit_held::text,unresolved_received_funds::text,pending_attempts::text,review_attempts::text
          FROM (${balances}) b
          WHERE (rental_outstanding>0 OR damage_outstanding>0 OR deposit_held>0 OR pending_attempts>0 OR review_attempts>0)
          AND ($1::timestamptz IS NULL OR (created_at,id)<($1::timestamptz,$2::uuid))
          ORDER BY created_at DESC,id DESC LIMIT 26`,
          [after?.at ?? null, after?.id ?? null],
        );
        return rows;
      });
    },
  };
}
