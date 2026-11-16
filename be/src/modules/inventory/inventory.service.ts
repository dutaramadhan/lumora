import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import {
  object,
  uuid,
  version,
} from '../catalog/business-config.validation.js';
import { rentalPeriod } from '../../shared/rental-period.js';
import {
  createAllocationService,
  type AllocationTransaction,
} from './allocation.service.js';
import {
  createInventoryRepository,
  inventoryQueries,
  type InventoryUnit,
} from './inventory.repository.js';

function reason(value: unknown) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > 500 ||
    value.includes('\0') ||
    Buffer.from(value).toString('utf8') !== value
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return value.trim();
}
const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
function key(value: unknown) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{32,128}$/.test(value))
    throw new AuthError(400, 'INVALID_REQUEST');
  return digest(value);
}
function pagination(value: unknown, history = false) {
  const input = object(
    value,
    history ? ['page', 'page_size', 'kind'] : ['page', 'page_size'],
  );
  function integer(value: unknown, fallback: number, max: number) {
    if (value === undefined) return fallback;
    if (
      typeof value !== 'string' ||
      !/^(0|[1-9][0-9]*)$/.test(value) ||
      !Number.isSafeInteger(Number(value)) ||
      Number(value) < 1 ||
      Number(value) > max
    )
      throw new AuthError(400, 'INVALID_REQUEST');
    return Number(value);
  }
  const page = integer(input.page, 1, 1000000),
    size = integer(input.page_size, 20, 100);
  const kind = input.kind ?? 'changes';
  if (
    typeof kind !== 'string' ||
    !['changes', 'maintenance', 'allocations'].includes(kind)
  )
    throw new AuthError(400, 'INVALID_REQUEST');
  return {
    page,
    size,
    kind: kind as 'changes' | 'maintenance' | 'allocations',
  };
}
export async function createInventoryService(
  pool: Pool,
  allocator = createAllocationService(pool),
) {
  const repository = createInventoryRepository(pool);
  await repository.checkSchema();
  async function withSession<T>(
    session: AdminSession,
    work: (
      tx: AllocationTransaction,
      queries: ReturnType<typeof inventoryQueries>,
    ) => Promise<T>,
  ) {
    const product = await repository.product();
    return allocator.withProduct(product, async (tx) => {
      await repository.authorize(tx.client, session);
      return work(tx, inventoryQueries(tx.client, product));
    });
  }
  return {
    async create(session: AdminSession, value: unknown, idempotency: unknown) {
      object(value, []);
      const keyHash = key(idempotency);
      const scope = `${session.user_id}:unit_create`;
      const requestHash = digest('inventory-unit-create:v1');
      return withSession(session, async (_tx, q) => {
        const replay = await q.replay(scope, keyHash, requestHash);
        if (replay) return { data: replay, replayed: true } as const;
        const unit = await q.createUnit();
        const result = { unit };
        await q.record({
          actor: session.user_id,
          unit: unit.id,
          action: 'UNIT_CREATED',
          reason: 'Unit baru dicatat',
          before: {},
          after: unit,
          maintenance: null,
          scope,
          key: keyHash,
          request: requestHash,
          result,
        });
        return { data: result, replayed: false } as const;
      });
    },
    async summary(session: AdminSession, id: string) {
      id = uuid(id).toLowerCase();
      return withSession(session, async (_tx, q) => ({
        unit: await q.unit(id),
        schedule: await q.schedule(id),
      }));
    },
    async photos(session: AdminSession, id: string, value: unknown) {
      id = uuid(id).toLowerCase();
      const { page, size } = pagination(value);
      return withSession(session, async (_tx, q) => {
        await q.unit(id);
        const { items, total } = await q.photos(id, (page - 1) * size, size);
        return {
          data: { items },
          pagination: { page, page_size: size, total },
        };
      });
    },
    async attachPhoto(
      session: AdminSession,
      id: string,
      value: unknown,
      idempotency: unknown,
    ) {
      id = uuid(id).toLowerCase();
      const input = object(value, [
        'version',
        'evidence_id',
        'caption',
        'reason',
      ]);
      const expected = version(input.version),
        evidence = uuid(input.evidence_id).toLowerCase(),
        caption = reason(input.caption),
        why = reason(input.reason),
        keyHash = key(idempotency);
      if (caption.length > 300) throw new AuthError(400, 'INVALID_REQUEST');
      const requestHash = digest(
          JSON.stringify({
            unit: id,
            version: expected,
            evidence_id: evidence,
            caption,
            reason: why,
          }),
        ),
        scope = `${session.user_id}:photo_attach`;
      return withSession(session, async (_tx, q) => {
        const replay = await q.replay(scope, keyHash, requestHash);
        if (replay) return replay;
        const before = await q.unit(id);
        if (before.version !== expected)
          throw new AuthError(409, 'INVENTORY_VERSION_CONFLICT');
        const photo = await q.attachPhoto(
          id,
          evidence,
          caption,
          why,
          session.user_id,
        );
        await q.bump(id);
        const result = { unit: await q.unit(id), photo };
        await q.rememberPhoto(
          scope,
          keyHash,
          requestHash,
          session.user_id,
          id,
          result,
        );
        return result;
      });
    },
    async list(session: AdminSession, value: unknown) {
      const { page, size } = pagination(value);
      return withSession(session, async (_tx, q) => {
        const { items, total } = await q.units((page - 1) * size, size);
        return {
          data: { items },
          pagination: { page, page_size: size, total },
        };
      });
    },
    async history(session: AdminSession, id: string, value: unknown) {
      id = uuid(id).toLowerCase();
      const { page, size, kind } = pagination(value, true);
      return withSession(session, async (_tx, q) => {
        await q.unit(id);
        const { items, total } = await q.history(
          id,
          kind,
          (page - 1) * size,
          size,
        );
        return {
          data: { items },
          pagination: { page, page_size: size, total },
        };
      });
    },
    async command(
      session: AdminSession,
      id: string,
      action: 'condition' | 'maintenance_create' | 'maintenance_cancel',
      value: unknown,
      idempotency: unknown,
      maintenanceId?: string,
    ) {
      id = uuid(id).toLowerCase();
      const maintenance =
        action === 'maintenance_cancel'
          ? uuid(maintenanceId).toLowerCase()
          : null;
      const input = object(
        value,
        action === 'condition'
          ? ['version', 'condition', 'is_active', 'reason']
          : action === 'maintenance_create'
            ? ['version', 'start_date', 'end_date', 'reason']
            : ['version', 'reason'],
      );
      const expected = version(input.version),
        why = reason(input.reason),
        keyHash = key(idempotency);
      let condition: InventoryUnit['condition'] = null,
        active = false,
        start = '',
        end = '';
      if (action === 'condition') {
        if (
          typeof input.condition !== 'string' ||
          !['GOOD', 'MINOR_DAMAGE', 'DAMAGED'].includes(input.condition) ||
          typeof input.is_active !== 'boolean'
        )
          throw new AuthError(400, 'INVALID_REQUEST');
        condition = input.condition as Exclude<
          InventoryUnit['condition'],
          null
        >;
        active = input.is_active;
      } else if (action === 'maintenance_create') {
        const period = rentalPeriod(input.start_date, input.end_date);
        start = period.start;
        end = period.end;
      }
      const normalized = {
        unit: id,
        maintenance,
        version: expected,
        reason: why,
        ...(action === 'condition'
          ? { condition, is_active: active }
          : action === 'maintenance_create'
            ? { start_date: start, end_date: end }
            : {}),
      };
      const requestHash = digest(JSON.stringify(normalized)),
        scope = `${session.user_id}:${action}`;
      return withSession(session, async (tx, q) => {
        const replay = await q.replay(scope, keyHash, requestHash);
        if (replay) return replay;
        const before = await q.unit(id);
        if (action === 'maintenance_cancel') {
          const existing = await q.maintenance(maintenance!, id);
          if (existing.version !== expected)
            throw new AuthError(409, 'INVENTORY_VERSION_CONFLICT');
          if (existing.status !== 'ACTIVE')
            throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
          await q.cancel(maintenance!);
          await q.bump(id);
          const maintenanceResult = await q.maintenance(maintenance!, id);
          const result = {
            unit: await q.unit(id),
            maintenance: maintenanceResult,
          };
          await q.record({
            actor: session.user_id,
            unit: id,
            action: 'MAINTENANCE_CANCELLED',
            reason: why,
            before: existing,
            after: maintenanceResult,
            maintenance,
            scope,
            key: keyHash,
            request: requestHash,
            result,
          });
          return result;
        }
        if (before.version !== expected)
          throw new AuthError(409, 'INVENTORY_VERSION_CONFLICT');
        if (action === 'condition') {
          if (before.condition === condition && before.is_active === active)
            throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
          if (
            (before.condition === 'DAMAGED' && condition !== 'DAMAGED') ||
            (before.condition === 'MINOR_DAMAGE' && condition === 'GOOD')
          )
            throw new AuthError(409, 'REPAIR_WORKFLOW_REQUIRED');
          if (active && condition !== 'GOOD')
            throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
          if (await q.blocking(id))
            throw new AuthError(409, 'INVENTORY_NOT_AVAILABLE');
          await q.condition(id, condition, active);
          const result = { unit: await q.unit(id) };
          await q.record({
            actor: session.user_id,
            unit: id,
            action: 'CONDITION_CHANGED',
            reason: why,
            before,
            after: result.unit,
            maintenance: null,
            scope,
            key: keyHash,
            request: requestHash,
            result,
          });
          return result;
        }
        await tx.assertMaintenance([id], { start, end });
        const created = await q.createMaintenance(
          id,
          start,
          end,
          why,
          session.user_id,
        );
        await q.bump(id);
        const maintenanceResult = await q.maintenance(created, id);
        const result = {
          unit: await q.unit(id),
          maintenance: maintenanceResult,
        };
        await q.record({
          actor: session.user_id,
          unit: id,
          action: 'MAINTENANCE_CREATED',
          reason: why,
          before: {},
          after: maintenanceResult,
          maintenance: created,
          scope,
          key: keyHash,
          request: requestHash,
          result,
        });
        return result;
      });
    },
  };
}
export type InventoryService = Awaited<
  ReturnType<typeof createInventoryService>
>;
