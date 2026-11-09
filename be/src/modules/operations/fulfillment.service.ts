import type { Pool } from 'pg';
import type { AdminSession } from '../auth/auth.types.js';
import { AuthError } from '../auth/auth.types.js';
import { object, uuid } from '../catalog/business-config.validation.js';
import { rentalPeriod } from '../../shared/rental-period.js';
import { commandKey } from '../payments/manual.validation.js';
import type { createAllocationService } from '../inventory/allocation.service.js';
import { createFulfillmentRepository } from './fulfillment.repository.js';
import {
  fulfillmentCommand,
  type FulfillmentAction,
  type HandoffWindowFixture,
} from './fulfillment.validation.js';
function pagination(q: Record<string, unknown>) {
  function n(v: unknown, fallback: number, max: number) {
    if (v === undefined) return fallback;
    if (
      typeof v !== 'string' ||
      !/^([1-9][0-9]*)$/.test(v) ||
      !Number.isSafeInteger(Number(v)) ||
      Number(v) > max
    )
      throw new AuthError(400, 'INVALID_REQUEST');
    return Number(v);
  }
  return { page: n(q.page, 1, 1000000), size: n(q.page_size, 20, 100) };
}
export async function createFulfillmentService(
  pool: Pool,
  allocator?: ReturnType<typeof createAllocationService>,
  fixture?: HandoffWindowFixture,
) {
  const repo = await createFulfillmentRepository(pool, allocator, fixture);
  return {
    list(s: AdminSession, value: unknown) {
      const q = object(value, [
        'start',
        'end',
        'method',
        'status',
        'page',
        'page_size',
      ]);
      if (
        q.method !== undefined &&
        (typeof q.method !== 'string' ||
          !['DELIVERY', 'PICKUP'].includes(q.method))
      )
        throw new AuthError(400, 'INVALID_REQUEST');
      if (
        q.status !== undefined &&
        (typeof q.status !== 'string' ||
          ![
            'CONFIRMED',
            'PREPARING',
            'READY',
            'ON_RENT',
            'RETURNED',
            'COMPLETED',
            'CANCELLED',
          ].includes(q.status))
      )
        throw new AuthError(400, 'INVALID_REQUEST');
      const period =
        q.start !== undefined || q.end !== undefined
          ? rentalPeriod(q.start, q.end)
          : null;
      return repo.list(s, {
        ...pagination(q),
        start: period?.start ?? null,
        end: period?.end ?? null,
        method: q.method === undefined ? null : String(q.method),
        status: q.status === undefined ? null : String(q.status),
      });
    },
    read(s: AdminSession, id: string, value: unknown) {
      const q = object(value, ['page', 'page_size']),
        p = pagination(q);
      return repo.read(s, uuid(id).toLowerCase(), p.page, p.size);
    },
    command(
      s: AdminSession,
      id: string,
      action: FulfillmentAction,
      body: unknown,
      key: unknown,
    ) {
      return repo.command(
        s,
        uuid(id).toLowerCase(),
        action,
        fulfillmentCommand(action, body),
        commandKey(key),
      );
    },
  };
}
export type FulfillmentService = Awaited<
  ReturnType<typeof createFulfillmentService>
>;
