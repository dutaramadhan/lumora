import type { Pool, PoolClient } from 'pg';
import { AuthError } from '../auth/auth.types.js';
import { rentalPeriod } from '../../shared/rental-period.js';
import {
  allocationQueries,
  createAllocationRepository,
  type AllocationPeriod,
  type SchedulingFixture,
} from './allocation.repository.js';

function uuid(value: string) {
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value))
    throw new AuthError(400, 'INVALID_REQUEST');
}
function period(value: AllocationPeriod) {
  rentalPeriod(value.start, value.end);
}

export interface AllocationTransaction {
  // Trusted callers insert agreements/idempotency/audit in this same transaction.
  // Product is already locked. No provider calls or nested transactions allowed.
  client: PoolClient;
  available: (requested: AllocationPeriod) => Promise<string[]>;
  allocate: (reservation: string) => Promise<string[]>;
  confirmHeld: (reservation: string) => Promise<boolean>;
  assertHandoff: (
    reservation: string,
    units: string[],
    occurredAt?: Readonly<Record<string, string>>,
  ) => Promise<void>;
  releaseExpiredHold: (reservation: string) => Promise<boolean>;
  cancelFuture: (reservation: string) => Promise<void>;
  assertMaintenance: (
    units: string[],
    requested: AllocationPeriod,
  ) => Promise<void>;
}

export function requireSchedulingPolicy(
  policy?: SchedulingFixture,
): SchedulingFixture {
  if (
    !policy ||
    policy.purpose !== 'SYNTHETIC' ||
    process.env.NODE_ENV === 'production'
  )
    throw new AuthError(503, 'BUSINESS_CONFIGURATION_REQUIRED');
  if (
    !Number.isInteger(policy.turnaround_days) ||
    policy.turnaround_days < 0 ||
    policy.turnaround_days > 366 ||
    typeof policy.allow_future_unreturned !== 'boolean'
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return policy;
}

export function createAllocationService(
  pool: Pool,
  scheduling?: SchedulingFixture,
) {
  // Copy once: caller mutation cannot change policy halfway through a transaction.
  const policy = scheduling && { ...scheduling };
  function requirePolicy(): SchedulingFixture {
    return requireSchedulingPolicy(policy);
  }
  const repository = createAllocationRepository(pool);
  return {
    async withProduct<T>(
      product: string,
      command: (tx: AllocationTransaction) => Promise<T>,
    ): Promise<T> {
      uuid(product);
      return repository.withProduct(product, async (client) => {
        const queries = allocationQueries(client, product);
        let active = true;
        function scope() {
          if (!active)
            throw new Error('Allocation transaction is no longer active');
        }
        try {
          return await command({
            client,
            async available(requested) {
              scope();
              period(requested);
              return queries.eligible(requested, requirePolicy());
            },
            async allocate(id) {
              scope();
              uuid(id);
              const policy = requirePolicy();
              const reservation = await queries.reservation(id);
              if (
                ![
                  'AWAITING_PAYMENT',
                  'CONFIRMED',
                  'PREPARING',
                  'READY',
                ].includes(reservation.status)
              )
                throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
              if (
                reservation.status === 'AWAITING_PAYMENT' &&
                !reservation.hold_live
              )
                throw new AuthError(409, 'PAYMENT_EXPIRED');
              // Never resurrect a physical-history allocation through reassignment.
              const units = await queries.eligible(
                {
                  start: reservation.rental_start,
                  end: reservation.rental_end,
                },
                policy,
                id,
              );
              if (units.length < reservation.quantity)
                throw new AuthError(409, 'INVENTORY_NOT_AVAILABLE');
              const selected = units.slice(0, reservation.quantity);
              await queries.replaceAssignments(
                id,
                selected,
                reservation.status === 'AWAITING_PAYMENT' ? 'HELD' : 'RESERVED',
              );
              return selected;
            },
            async assertHandoff(id, units, occurredAt) {
              scope();
              uuid(id);
              if (
                units.length < 1 ||
                units.length > 2 ||
                new Set(units).size !== units.length
              )
                throw new AuthError(400, 'INVALID_REQUEST');
              units.forEach(uuid);
              const scheduling = requirePolicy(),
                r = await queries.reservation(id);
              await client.query(
                'SELECT id FROM lumora.inventory_units WHERE product_id=$1 ORDER BY id FOR UPDATE',
                [product],
              );
              const assigned = (
                await client.query<{
                  unit_id: string;
                  allocation_state: string;
                  handed_over_at: string | null;
                  returned_at: string | null;
                  inspection_cleared_at: string | null;
                }>(
                  'SELECT unit_id,allocation_state,handed_over_at,returned_at,inspection_cleared_at FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id,id FOR UPDATE',
                  [id],
                )
              ).rows;
              if (
                !['CONFIRMED', 'PREPARING', 'READY'].includes(r.status) ||
                assigned.length !== r.quantity ||
                units.length !== r.quantity ||
                assigned.some(
                  (u) =>
                    !units.includes(u.unit_id) ||
                    u.allocation_state !== 'RESERVED' ||
                    u.handed_over_at !== null ||
                    u.returned_at !== null ||
                    u.inspection_cleared_at !== null,
                )
              )
                throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
              // Physical handoff never uses the future-unreturned allocation allowance.
              const eligible = await queries.eligible(
                { start: r.rental_start, end: r.rental_end },
                { ...scheduling, allow_future_unreturned: false },
                id,
              );
              if (units.some((id) => !eligible.includes(id)))
                throw new AuthError(409, 'INVENTORY_NOT_AVAILABLE');
              for (const unit of units) {
                const at = occurredAt?.[unit];
                if (
                  occurredAt &&
                  (!at || Object.keys(occurredAt).length !== units.length)
                )
                  throw new AuthError(400, 'INVALID_REQUEST');
                if (
                  (
                    await client.query(
                      `SELECT 1 FROM lumora.reservation_units u WHERE u.unit_id=$1 AND u.reservation_id<>$2 AND u.handed_over_at IS NOT NULL AND (u.inspection_cleared_at IS NULL OR u.inspection_cleared_at>coalesce($3::timestamptz,clock_timestamp())) LIMIT 1`,
                      [unit, id, at ?? null],
                    )
                  ).rowCount
                )
                  throw new AuthError(409, 'INVENTORY_NOT_AVAILABLE');
              }
            },
            async confirmHeld(id) {
              scope();
              uuid(id);
              // Missing approval must never prevent recording genuine money, but
              // it cannot grant an inventory confirmation either.
              if (!policy || process.env.NODE_ENV === 'production')
                return false;
              const scheduling = requirePolicy();
              const reservation = await queries.reservation(id);
              if (
                reservation.status !== 'AWAITING_PAYMENT' ||
                !reservation.hold_live
              )
                return false;
              const held = await client.query<{
                unit_id: string;
                allocation_state: string;
                handed_over_at: string | null;
              }>(
                'SELECT unit_id,allocation_state,handed_over_at FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id FOR UPDATE',
                [id],
              );
              const eligible = await queries.eligible(
                {
                  start: reservation.rental_start,
                  end: reservation.rental_end,
                },
                scheduling,
                id,
              );
              if (
                held.rows.length !== reservation.quantity ||
                held.rows.some(
                  (row) =>
                    row.allocation_state !== 'HELD' ||
                    row.handed_over_at !== null ||
                    !eligible.includes(row.unit_id),
                )
              )
                return false;
              // Recheck the deadline at mutation time, after any lock wait. Never
              // replace assignments or choose a different unit for late money.
              const confirmed = await client.query(
                "UPDATE lumora.reservations SET status='CONFIRMED',version=version+1,updated_at=clock_timestamp() WHERE id=$1 AND status='AWAITING_PAYMENT' AND hold_expires_at>clock_timestamp() RETURNING id",
                [id],
              );
              if (!confirmed.rowCount) return false;
              await client.query(
                "UPDATE lumora.reservation_units SET allocation_state='RESERVED' WHERE reservation_id=$1",
                [id],
              );
              return true;
            },
            async releaseExpiredHold(id) {
              scope();
              uuid(id);
              const reservation = await queries.reservation(id);
              if (
                reservation.status !== 'AWAITING_PAYMENT' ||
                reservation.hold_live
              )
                return false;
              const held = await client.query(
                'SELECT allocation_state,handed_over_at FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id,id FOR UPDATE',
                [id],
              );
              if (
                held.rows.length !== reservation.quantity ||
                held.rows.some(
                  (row) =>
                    row.allocation_state !== 'HELD' ||
                    row.handed_over_at !== null,
                )
              )
                return false;
              const changed = await client.query(
                "UPDATE lumora.reservations SET status='EXPIRED',version=version+1,updated_at=clock_timestamp() WHERE id=$1 AND status='AWAITING_PAYMENT' AND hold_expires_at<=clock_timestamp() RETURNING id",
                [id],
              );
              if (!changed.rowCount) return false;
              await client.query(
                "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1",
                [id],
              );
              return true;
            },
            async cancelFuture(id) {
              scope();
              uuid(id);
              const r = await queries.reservation(id);
              if (
                ![
                  'AWAITING_PAYMENT',
                  'CONFIRMED',
                  'PREPARING',
                  'READY',
                ].includes(r.status)
              )
                throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
              const future = await client.query(
                "SELECT rental_start >= (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date ok FROM lumora.reservations WHERE id=$1",
                [id],
              );
              await client.query(
                'SELECT id FROM lumora.inventory_units WHERE product_id=$1 ORDER BY id FOR UPDATE',
                [product],
              );
              const history = await client.query(
                'SELECT handed_over_at,returned_at,inspection_cleared_at,allocation_state FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id,id FOR UPDATE',
                [id],
              );
              if (
                !future.rows[0].ok ||
                history.rows.length !== r.quantity ||
                history.rows.some(
                  (u) =>
                    u.handed_over_at !== null ||
                    u.returned_at !== null ||
                    u.inspection_cleared_at !== null ||
                    !['HELD', 'RESERVED'].includes(u.allocation_state),
                )
              )
                throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
              await client.query(
                "UPDATE lumora.reservations SET status='CANCELLED',version=version+1,updated_at=clock_timestamp() WHERE id=$1",
                [id],
              );
              await client.query(
                "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1",
                [id],
              );
            },
            async assertMaintenance(units, requested) {
              scope();
              period(requested);
              const policy = requirePolicy();
              if (
                units.length < 1 ||
                units.length > 2 ||
                new Set(units).size !== units.length
              )
                throw new AuthError(400, 'INVALID_REQUEST');
              units.forEach(uuid);
              if (
                await queries.maintenanceConflicts(
                  units,
                  requested,
                  policy.turnaround_days,
                )
              )
                throw new AuthError(409, 'INVENTORY_NOT_AVAILABLE');
            },
          });
        } finally {
          active = false;
        }
      });
    },
  };
}
