import type { Pool } from 'pg';
import type { AdminSession } from '../auth/auth.types.js';
import { AuthError } from '../auth/auth.types.js';
import { object, uuid } from '../catalog/business-config.validation.js';
import { commandKey } from '../payments/manual.validation.js';
import { createDepositRepository } from './deposit.repository.js';
import { collection, settlement } from './deposit.validation.js';
import type { createAllocationService } from '../inventory/allocation.service.js';
export async function createDepositService(
  pool: Pool,
  allocator?: ReturnType<typeof createAllocationService>,
) {
  const repo = createDepositRepository(pool, allocator);
  await repo.checkSchema();
  return {
    read(s: AdminSession, id: string, value: unknown) {
      const q = object(value, ['page', 'page_size', 'kind']);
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
      const kind = q.kind ?? 'movements';
      if (kind !== 'movements' && kind !== 'damage-receipts')
        throw new AuthError(400, 'INVALID_REQUEST');
      return repo.read(
        s,
        uuid(id).toLowerCase(),
        n(q.page, 1, 1000000),
        n(q.page_size, 20, 100),
        kind,
      );
    },
    collect: (s: AdminSession, id: string, body: unknown, key: unknown) =>
      repo.collect(
        s,
        uuid(id).toLowerCase(),
        collection(body),
        commandKey(key),
      ),
    settle: (s: AdminSession, id: string, body: unknown, key: unknown) =>
      repo.settle(s, uuid(id).toLowerCase(), settlement(body), commandKey(key)),
    damageReceipt: (s: AdminSession, id: string, body: unknown, key: unknown) =>
      repo.damageReceipt(
        s,
        uuid(id).toLowerCase(),
        collection(body),
        commandKey(key),
      ),
  };
}
export type DepositService = Awaited<ReturnType<typeof createDepositService>>;
