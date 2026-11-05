import type { Pool, PoolClient } from 'pg';
import { AuthError } from '../auth/auth.types.js';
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
  for (const date of [value.start, value.end]) {
    if (typeof date !== 'string' || !/^[1-9][0-9]{3}-\d{2}-\d{2}$/.test(date))
      throw new AuthError(400, 'INVALID_RENTAL_PERIOD');
    const stamp = Date.parse(`${date}T00:00:00Z`);
    if (
      !Number.isFinite(stamp) ||
      new Date(stamp).toISOString().slice(0, 10) !== date
    )
      throw new AuthError(400, 'INVALID_RENTAL_PERIOD');
  }
  if (value.start >= value.end)
    throw new AuthError(400, 'INVALID_RENTAL_PERIOD');
}

export interface AllocationTransaction {
  // Trusted callers insert agreements/idempotency/audit in this same transaction.
  // Product is already locked. No provider calls or nested transactions allowed.
  client: PoolClient;
  available: (requested: AllocationPeriod) => Promise<string[]>;
  allocate: (reservation: string) => Promise<string[]>;
  assertMaintenance: (
    units: string[],
    requested: AllocationPeriod,
  ) => Promise<void>;
}

export function createAllocationService(
  pool: Pool,
  scheduling?: SchedulingFixture,
) {
  // Copy once: caller mutation cannot change policy halfway through a transaction.
  const policy = scheduling && { ...scheduling };
  function requirePolicy(): SchedulingFixture {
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
