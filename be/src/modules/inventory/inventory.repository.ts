import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
export interface InventoryUnit {
  id: string;
  code: string;
  condition: 'GOOD' | 'MINOR_DAMAGE' | 'DAMAGED' | null;
  is_active: boolean;
  version: number;
  updated_at: string;
}
function instants<T extends object>(row: T): T {
  const result = { ...row } as Record<string, unknown>;
  for (const field of [
    'updated_at',
    'created_at',
    'cancelled_at',
    'handed_over_at',
    'returned_at',
    'inspection_cleared_at',
  ])
    if (typeof result[field] === 'string')
      result[field] = (result[field] as string)
        .replace(' ', 'T')
        .replace(/\+00(?::00)?$/, 'Z');
  return result as T;
}
export function createInventoryRepository(pool: Pool) {
  return {
    async checkSchema() {
      const result = await pool.query(
        "SELECT to_regclass('lumora.inventory_events') IS NOT NULL AND to_regclass('lumora.inventory_command_keys') IS NOT NULL AND to_regclass('lumora.inventory_photos') IS NOT NULL AND to_regclass('lumora.inventory_unit_number_seq') IS NOT NULL AS ready",
      );
      if (!result.rows[0]?.ready)
        throw new Error('Inventory command schema migration is required');
    },
    async product() {
      const result = await pool.query<{ id: string }>(
        'SELECT id FROM lumora.products ORDER BY id',
      );
      if (!result.rows[0]) throw new AuthError(404, 'NOT_FOUND');
      return result.rows[0].id;
    },
    async authorize(client: PoolClient, session: AdminSession) {
      const actor = (
        await client.query<{ role: string }>(
          'SELECT role FROM lumora.users WHERE id=$1 AND is_active FOR SHARE',
          [session.user_id],
        )
      ).rows[0];
      const valid = await client.query(
        'SELECT 1 FROM lumora.admin_sessions WHERE user_id=$1 AND token_hash=$2 AND revoked_at IS NULL AND expires_at>clock_timestamp()',
        [session.user_id, session.token_hash],
      );
      if (!actor || !valid.rowCount)
        throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
      if (!['ADMIN', 'OWNER'].includes(actor.role))
        throw new AuthError(403, 'ACCESS_DENIED');
    },
  };
}
export function inventoryQueries(client: PoolClient, product: string) {
  return {
    async units(offset: number, size: number) {
      const items = (
        await client.query<InventoryUnit>(
          'SELECT id,code,condition,is_active,version,updated_at FROM lumora.inventory_units WHERE product_id=$1 ORDER BY length(code),code LIMIT $2 OFFSET $3',
          [product, size, offset],
        )
      ).rows.map(instants);
      const { rows } = await client.query<{ count: string }>(
        'SELECT count(*) FROM lumora.inventory_units WHERE product_id=$1',
        [product],
      );
      return { items, total: Number(rows[0]!.count) };
    },
    async createUnit() {
      const { rows } = await client.query<InventoryUnit>(
        `WITH code_number AS (SELECT nextval('lumora.inventory_unit_number_seq')::text AS n)
         INSERT INTO lumora.inventory_units(id,product_id,code)
         SELECT $1,$2,'ROTARY-' || lpad(n,greatest(3,length(n)),'0') FROM code_number
         RETURNING id,code,condition,is_active,version,updated_at`,
        [randomUUID(), product],
      );
      return instants(rows[0]!);
    },
    async photos(unit: string, offset: number, limit: number) {
      const items = (
        await client.query(
          'SELECT id,unit_id,evidence_id,caption,reason,actor_id,created_at FROM lumora.inventory_photos WHERE unit_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3',
          [unit, limit, offset],
        )
      ).rows.map(instants);
      const total = Number(
        (
          await client.query(
            'SELECT count(*) FROM lumora.inventory_photos WHERE unit_id=$1',
            [unit],
          )
        ).rows[0].count,
      );
      return { items, total };
    },
    async schedule(unit: string) {
      const projection = `SELECT ru.id,ru.reservation_id,r.code AS booking_code,r.rental_start,r.rental_end,r.status,ru.allocation_state,ru.handed_over_at,ru.returned_at,ru.inspection_cleared_at
        FROM lumora.reservation_units ru JOIN lumora.reservations r ON r.id=ru.reservation_id WHERE ru.unit_id=$1`;
      const today = "(clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date";
      const live =
        "ru.allocation_state NOT IN ('RELEASED','CLEARED') AND r.status NOT IN ('CANCELLED','EXPIRED','COMPLETED')";
      const current = (
        await client.query(
          `${projection} AND ((ru.handed_over_at IS NOT NULL AND ru.inspection_cleared_at IS NULL) OR (${live} AND r.rental_start<=${today} AND r.rental_end>${today})) ORDER BY r.rental_start,ru.id`,
          [unit],
        )
      ).rows.map(instants);
      const next =
        (
          await client.query(
            `${projection} AND ${live} AND r.rental_start>${today} ORDER BY r.rental_start,ru.id LIMIT 1`,
            [unit],
          )
        ).rows.map(instants)[0] ?? null;
      return {
        current,
        next,
        next_maintenance:
          (
            await client.query(
              "SELECT id,start_date,end_date,status,version,reason,created_by,created_at,cancelled_at FROM lumora.maintenance_blocks WHERE unit_id=$1 AND status='ACTIVE' AND end_date>(clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date ORDER BY start_date,id LIMIT 1",
              [unit],
            )
          ).rows.map(instants)[0] ?? null,
        is_availability: false as const,
        physical_readiness: 'NOT_ASSERTED' as const,
      };
    },
    async attachPhoto(
      unit: string,
      evidence: string,
      caption: string,
      reason: string,
      actor: string,
    ) {
      const media = (
        await client.query(
          'SELECT kind,archived FROM lumora.media_objects WHERE id=$1 FOR SHARE',
          [evidence],
        )
      ).rows[0];
      if (!media || media.kind !== 'EVIDENCE' || media.archived)
        throw new AuthError(400, 'INVALID_REQUEST');
      if (
        (
          await client.query(
            'SELECT 1 FROM lumora.inventory_photos WHERE evidence_id=$1',
            [evidence],
          )
        ).rowCount
      )
        throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
      const photo = instants(
        (
          await client.query(
            'INSERT INTO lumora.inventory_photos(id,unit_id,evidence_id,caption,reason,actor_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',
            [randomUUID(), unit, evidence, caption, reason, actor],
          )
        ).rows[0]!,
      );
      await client.query(
        "INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id) VALUES($1,$2,'INVENTORY_PHOTO_ATTACHED','INVENTORY_PHOTO',$3)",
        [randomUUID(), actor, photo.id],
      );
      return photo;
    },
    async rememberPhoto(
      scope: string,
      key: string,
      request: string,
      actor: string,
      unit: string,
      result: unknown,
    ) {
      await client.query(
        'INSERT INTO lumora.inventory_command_keys(command_scope,key_digest,request_digest,actor_id,unit_id,result) VALUES($1,$2,$3,$4,$5,$6)',
        [scope, key, request, actor, unit, JSON.stringify(result)],
      );
    },
    async unit(id: string) {
      const row = (
        await client.query<InventoryUnit>(
          'SELECT id,code,condition,is_active,version,updated_at FROM lumora.inventory_units WHERE product_id=$1 AND id=$2 FOR UPDATE',
          [product, id],
        )
      ).rows[0];
      if (!row) throw new AuthError(404, 'NOT_FOUND');
      return instants(row);
    },
    async blocking(id: string) {
      return !!(
        await client.query(
          `SELECT 1 FROM lumora.reservation_units ru JOIN lumora.reservations r ON r.id=ru.reservation_id WHERE ru.unit_id=$1 AND (
        (ru.allocation_state<>'RELEASED' AND r.status NOT IN ('CANCELLED','EXPIRED') AND
          (ru.allocation_state<>'CLEARED' OR r.rental_end>(clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date))
        OR (ru.handed_over_at IS NOT NULL AND ru.inspection_cleared_at IS NULL)) LIMIT 1`,
          [id],
        )
      ).rowCount;
    },
    async condition(
      id: string,
      condition: InventoryUnit['condition'],
      active: boolean,
    ) {
      await client.query(
        'UPDATE lumora.inventory_units SET condition=$2,is_active=$3,version=version+1,updated_at=clock_timestamp() WHERE id=$1',
        [id, condition, active],
      );
    },
    async bump(id: string) {
      await client.query(
        'UPDATE lumora.inventory_units SET version=version+1,updated_at=clock_timestamp() WHERE id=$1',
        [id],
      );
    },
    async maintenance(id: string, unit: string) {
      const row = (
        await client.query(
          'SELECT id,unit_id,start_date,end_date,status,version,reason,created_by,created_at,cancelled_at FROM lumora.maintenance_blocks WHERE id=$1 AND product_id=$2 AND unit_id=$3 FOR UPDATE',
          [id, product, unit],
        )
      ).rows[0];
      if (!row) throw new AuthError(404, 'NOT_FOUND');
      return instants(row);
    },
    async createMaintenance(
      unit: string,
      start: string,
      end: string,
      reason: string,
      actor: string,
    ) {
      const id = randomUUID();
      await client.query(
        "INSERT INTO lumora.maintenance_blocks(id,product_id,unit_id,start_date,end_date,status,reason,created_by) VALUES($1,$2,$3,$4,$5,'ACTIVE',$6,$7)",
        [id, product, unit, start, end, reason, actor],
      );
      return id;
    },
    async cancel(id: string) {
      await client.query(
        "UPDATE lumora.maintenance_blocks SET status='CANCELLED',version=version+1,cancelled_at=clock_timestamp() WHERE id=$1",
        [id],
      );
    },
    async replay(scope: string, key: string, request: string) {
      const row = (
        await client.query<{
          request_digest: string;
          result: Record<string, unknown>;
        }>(
          'SELECT request_digest,result FROM lumora.inventory_command_keys WHERE command_scope=$1 AND key_digest=$2 FOR UPDATE',
          [scope, key],
        )
      ).rows[0];
      if (row && row.request_digest !== request)
        throw new AuthError(409, 'IDEMPOTENCY_KEY_REUSED');
      return row?.result;
    },
    async record({
      actor,
      unit,
      action,
      reason,
      before,
      after,
      maintenance,
      scope,
      key,
      request,
      result,
    }: {
      actor: string;
      unit: string;
      action: string;
      reason: string;
      before: unknown;
      after: unknown;
      maintenance: string | null;
      scope: string;
      key: string;
      request: string;
      result: unknown;
    }) {
      const id = randomUUID();
      await client.query(
        'INSERT INTO lumora.inventory_events(id,product_id,unit_id,maintenance_id,actor_id,action,reason,before_state,after_state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [
          id,
          product,
          unit,
          maintenance,
          actor,
          action,
          reason,
          JSON.stringify(before),
          JSON.stringify(after),
        ],
      );
      await client.query(
        "INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id) VALUES($1,$2,$3,'INVENTORY_EVENT',$4)",
        [randomUUID(), actor, action, id],
      );
      await client.query(
        'INSERT INTO lumora.inventory_command_keys(command_scope,key_digest,request_digest,actor_id,unit_id,result) VALUES($1,$2,$3,$4,$5,$6)',
        [scope, key, request, actor, unit, JSON.stringify(result)],
      );
    },
    async history(
      unit: string,
      kind: 'changes' | 'maintenance' | 'allocations',
      offset: number,
      limit: number,
    ) {
      // Each query has a fixed allowlisted projection; no customer/phone/payment joins.
      const queries = {
        changes:
          'SELECT id,actor_id,action,reason,before_state,after_state,created_at FROM lumora.inventory_events WHERE unit_id=$1 ORDER BY created_at DESC,id DESC',
        maintenance:
          'SELECT id,start_date,end_date,status,version,reason,created_by,created_at,cancelled_at FROM lumora.maintenance_blocks WHERE unit_id=$1 ORDER BY created_at DESC,id DESC',
        allocations:
          'SELECT ru.id,ru.reservation_id,r.rental_start,r.rental_end,r.status,ru.allocation_state,ru.handed_over_at,ru.returned_at,ru.inspection_cleared_at,r.created_at FROM lumora.reservation_units ru JOIN lumora.reservations r ON r.id=ru.reservation_id WHERE ru.unit_id=$1 ORDER BY r.created_at DESC,ru.id DESC',
      };
      const source = {
        changes: 'lumora.inventory_events',
        maintenance: 'lumora.maintenance_blocks',
        allocations: 'lumora.reservation_units',
      }[kind];
      const total = Number(
        (
          await client.query(
            `SELECT count(*) FROM ${source} WHERE unit_id=$1`,
            [unit],
          )
        ).rows[0].count,
      );
      const items = (
        await client.query(queries[kind] + ' LIMIT $2 OFFSET $3', [
          unit,
          limit,
          offset,
        ])
      ).rows;
      return { items: items.map(instants), total };
    },
  };
}
