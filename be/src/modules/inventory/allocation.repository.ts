import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError } from '../auth/auth.types.js';

export interface AllocationPeriod {
  start: string;
  end: string;
}
export interface SchedulingFixture {
  purpose: 'SYNTHETIC';
  turnaround_days: number;
  allow_future_unreturned: boolean;
}
interface Reservation {
  id: string;
  rental_start: string;
  rental_end: string;
  quantity: number;
  status: string;
  hold_live: boolean;
}

// Every inventory command uses a fresh READ COMMITTED snapshot after this lock.
// The client is for trusted command integration only, never an HTTP CRUD surface.
export function createAllocationRepository(pool: Pool) {
  return {
    async withProduct<T>(
      product: string,
      work: (client: PoolClient) => Promise<T>,
    ): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        const locked = await client.query(
          'SELECT id FROM lumora.products WHERE id=$1 ORDER BY id FOR UPDATE',
          [product],
        );
        if (!locked.rowCount) throw new AuthError(404, 'NOT_FOUND');
        const result = await work(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

export function allocationQueries(client: PoolClient, product: string) {
  return {
    async reservation(id: string) {
      const result = await client.query<Reservation>(
        'SELECT id,rental_start,rental_end,quantity,status,(hold_expires_at>clock_timestamp()) AS hold_live FROM lumora.reservations WHERE product_id=$1 AND id=$2 FOR UPDATE',
        [product, id],
      );
      if (!result.rows[0]) throw new AuthError(404, 'NOT_FOUND');
      return result.rows[0];
    },
    async eligible(
      period: AllocationPeriod,
      policy: SchedulingFixture,
      excluding: string | null = null,
    ) {
      const result = await client.query<{ id: string }>(
        `SELECT u.id FROM lumora.inventory_units u
         WHERE u.product_id=$1 AND u.is_active AND u.condition='GOOD'
         AND NOT EXISTS (
           SELECT 1 FROM lumora.reservation_units ru
           JOIN lumora.reservations r ON r.id=ru.reservation_id
           WHERE ru.unit_id=u.id AND ($5::uuid IS NULL OR r.id<>$5) AND (
             (ru.allocation_state<>'RELEASED' AND r.status NOT IN ('CANCELLED','EXPIRED')
              AND $2::date < r.rental_end+$4::integer AND $3::date+$4::integer > r.rental_start)
             OR (ru.handed_over_at IS NOT NULL AND ru.inspection_cleared_at IS NULL
               AND (ru.returned_at IS NOT NULL OR NOT $6::boolean
                 OR r.rental_end <= (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date
                 OR $2::date < r.rental_end))
             OR (ru.inspection_cleared_at IS NOT NULL
               AND $2::date < (ru.inspection_cleared_at AT TIME ZONE 'Asia/Jakarta')::date+$4::integer
               AND $3::date+$4::integer > r.rental_start)))
         AND NOT EXISTS (
           SELECT 1 FROM lumora.maintenance_blocks m WHERE m.unit_id=u.id AND m.status='ACTIVE'
             AND $2::date < m.end_date+$4::integer AND $3::date+$4::integer > m.start_date)
         ORDER BY u.id`,
        [
          product,
          period.start,
          period.end,
          policy.turnaround_days,
          excluding,
          policy.allow_future_unreturned,
        ],
      );
      return result.rows.map((row) => row.id);
    },
    async replaceAssignments(
      id: string,
      units: string[],
      state: 'HELD' | 'RESERVED',
    ) {
      await client.query(
        'SELECT id FROM lumora.inventory_units WHERE product_id=$1 ORDER BY id FOR UPDATE',
        [product],
      );
      const history = await client.query(
        'SELECT id,handed_over_at FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id,id FOR UPDATE',
        [id],
      );
      if (history.rows.some((row) => row.handed_over_at !== null))
        throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
      await client.query(
        'DELETE FROM lumora.reservation_units WHERE reservation_id=$1 AND NOT (unit_id=ANY($2::uuid[]))',
        [id, units],
      );
      for (const unit of units)
        await client.query(
          'INSERT INTO lumora.reservation_units(id,product_id,reservation_id,unit_id,allocation_state) VALUES($1,$2,$3,$4,$5) ON CONFLICT(reservation_id,unit_id) DO UPDATE SET allocation_state=EXCLUDED.allocation_state',
          [randomUUID(), product, id, unit, state],
        );
    },
    async maintenanceConflicts(
      units: string[],
      period: AllocationPeriod,
      buffer: number,
    ) {
      const found = await client.query<{ id: string; blocked: boolean }>(
        `SELECT u.id, (
          EXISTS(SELECT 1 FROM lumora.reservation_units ru JOIN lumora.reservations r ON r.id=ru.reservation_id
            WHERE ru.unit_id=u.id AND (
              (ru.allocation_state<>'RELEASED' AND r.status NOT IN ('CANCELLED','EXPIRED')
               AND $3::date < r.rental_end+$5::integer AND $4::date+$5::integer > r.rental_start)
              OR (ru.handed_over_at IS NOT NULL AND ru.inspection_cleared_at IS NULL)))
          OR EXISTS(SELECT 1 FROM lumora.maintenance_blocks m WHERE m.unit_id=u.id AND m.status='ACTIVE'
            AND $3::date < m.end_date+$5::integer AND $4::date+$5::integer > m.start_date)
        ) AS blocked FROM lumora.inventory_units u WHERE u.product_id=$1 AND u.id=ANY($2::uuid[])
        ORDER BY u.id FOR UPDATE OF u`,
        [product, units, period.start, period.end, buffer],
      );
      return (
        found.rows.length !== units.length ||
        found.rows.some((row) => row.blocked)
      );
    },
  };
}
