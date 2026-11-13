import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import { MAX_MONEY } from '../catalog/business-config.validation.js';
import { createAllocationService } from '../inventory/allocation.service.js';
import { fingerprint } from '../payments/manual.validation.js';
import { createAdminReservationRepository } from '../reservations/admin-reservation.repository.js';
import type { ReturnCommand } from './returns.validation.js';

const invalidState = () => new AuthError(409, 'INVALID_STATUS_TRANSITION');
interface Assignment {
  id: string;
  unit_id: string;
  allocation_state: string;
  handed_over_at: string | null;
  returned_at: string | null;
}
const assignmentRead = `
 SELECT u.id,u.unit_id,i.code,u.allocation_state,u.handed_over_at,u.returned_at,u.inspection_cleared_at,
   i.condition,i.is_active,
   CASE WHEN rr.reservation_unit_id IS NOT NULL THEN to_jsonb(rr) END receipt,
   CASE WHEN ri.id IS NOT NULL THEN to_jsonb(ri) END inspection,
   CASE WHEN d.return_item_id IS NOT NULL THEN jsonb_build_object(
     'description',d.description,'estimated_cost',d.estimated_cost::text,
     'review',CASE WHEN rv.return_item_id IS NOT NULL THEN to_jsonb(rv)||jsonb_build_object('final_cost',rv.final_cost::text) END,
     'repair',to_jsonb(rc)) END damage
 FROM lumora.reservation_units u JOIN lumora.inventory_units i ON i.id=u.unit_id
 LEFT JOIN lumora.return_receipts rr ON rr.reservation_unit_id=u.id
 LEFT JOIN lumora.return_items ri ON ri.reservation_unit_id=u.id
 LEFT JOIN lumora.unit_damages d ON d.return_item_id=ri.id
 LEFT JOIN lumora.unit_damage_reviews rv ON rv.return_item_id=d.return_item_id
 LEFT JOIN lumora.unit_repair_closures rc ON rc.return_item_id=d.return_item_id
 WHERE u.reservation_id=$1 ORDER BY u.unit_id,u.id`;

async function validateTime(
  c: PoolClient,
  at: string,
  earliest: string | null,
) {
  const { rows } = await c.query(
    'SELECT $1::timestamptz BETWEEN $2::timestamptz AND clock_timestamp() valid',
    [at, earliest],
  );
  if (!rows[0].valid) throw new AuthError(400, 'INVALID_REQUEST');
}

export async function createReturnsRepository(
  pool: Pool,
  allocator = createAllocationService(pool),
) {
  const authority = createAdminReservationRepository(pool);
  const schema = await pool.query(
    "SELECT to_regclass('lumora.return_command_keys') IS NOT NULL ready",
  );
  if (!schema.rows[0].ready)
    throw new Error('Unit returns schema migration is required');
  async function locked<T>(
    session: AdminSession,
    id: string,
    work: (c: PoolClient) => Promise<T>,
  ) {
    const product = await authority.product(id);
    return allocator.withProduct(product, async ({ client }) => {
      await authority.authorize(client, session);
      return work(client);
    });
  }
  async function booking(c: PoolClient, id: string) {
    const { rows } = await c.query<{
      id: string;
      code: string;
      version: number;
      status: string;
      quantity: number;
      rental_end: string;
      product_id: string;
    }>(
      'SELECT id,code,version,status,quantity,rental_end,product_id FROM lumora.reservations WHERE id=$1 FOR UPDATE',
      [id],
    );
    if (!rows[0]) throw new AuthError(404, 'NOT_FOUND');
    return rows[0];
  }
  return {
    async list(session: AdminSession, page: number, size: number) {
      const product = await authority.product();
      return allocator.withProduct(product, async ({ client: c }) => {
        await authority.authorize(c, session);
        const { rows } = await c.query(
          `
          SELECT r.id,r.code,r.status,r.version,r.rental_end,r.quantity,
            count(*) FILTER (WHERE u.returned_at IS NOT NULL)::integer returned,
            count(*) FILTER (WHERE u.inspection_cleared_at IS NOT NULL)::integer cleared
          FROM lumora.reservations r JOIN lumora.reservation_units u ON u.reservation_id=r.id
          WHERE r.product_id=$3 AND r.status IN ('ON_RENT','RETURNED','COMPLETED')
          GROUP BY r.id ORDER BY (r.status='ON_RENT') DESC,r.rental_end,r.id LIMIT $1 OFFSET $2`,
          [size + 1, (page - 1) * size, product],
        );
        return {
          items: rows.slice(0, size),
          pagination: { page, page_size: size, has_more: rows.length > size },
        };
      });
    },
    read(session: AdminSession, id: string) {
      return locked(session, id, async (c) => ({
        reservation: await booking(c, id),
        units: (await c.query(assignmentRead, [id])).rows,
        physical_readiness: 'NOT_ASSERTED',
      }));
    },
    command(
      session: AdminSession,
      id: string,
      assignment: string | null,
      input: ReturnCommand,
      key: string,
    ) {
      return locked(session, id, async (c) => {
        const keyDigest = fingerprint(key);
        const requestDigest = fingerprint({ id, assignment, input });
        const replay = (
          await c.query(
            'SELECT request_digest,result FROM lumora.return_command_keys WHERE actor_id=$1 AND key_digest=$2',
            [session.user_id, keyDigest],
          )
        ).rows[0];
        if (replay) {
          if (replay.request_digest !== requestDigest)
            throw new AuthError(409, 'IDEMPOTENCY_KEY_REUSED');
          return replay.result;
        }
        const r = await booking(c, id);
        if (r.version !== input.version)
          throw new AuthError(409, 'RESERVATION_VERSION_CONFLICT');
        const actor = session.user_id;
        async function finish(status: string) {
          await c.query(
            'UPDATE lumora.reservations SET status=$2,version=version+1,updated_at=clock_timestamp() WHERE id=$1',
            [id, status],
          );
          await c.query(
            'INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id) VALUES($1,$2,$3,$4,$5)',
            [
              randomUUID(),
              actor,
              input.action === 'complete'
                ? 'RESERVATION_COMPLETED'
                : 'RETURN_' + input.action.toUpperCase().replaceAll('-', '_'),
              assignment ? 'RESERVATION_UNIT' : 'RESERVATION',
              assignment ?? id,
            ],
          );
          const result = {
            reservation: { id, status, version: r.version + 1 },
            reservation_unit_id: assignment,
            action: input.action,
          };
          await c.query(
            'INSERT INTO lumora.return_command_keys(actor_id,key_digest,request_digest,reservation_id,result) VALUES($1,$2,$3,$4,$5)',
            [actor, keyDigest, requestDigest, id, result],
          );
          return result;
        }
        if (input.action === 'complete') {
          if (r.status !== 'RETURNED') throw invalidState();
          const inspection = await c.query<{ ready: boolean }>(
            'SELECT coalesce(lumora.deposit_inspection_ready($1),false) ready',
            [id],
          );
          if (!inspection.rows[0]?.ready)
            throw new AuthError(409, 'INSPECTION_REQUIRED');
          return finish('COMPLETED');
        }
        if (!['ON_RENT', 'RETURNED', 'COMPLETED'].includes(r.status))
          throw invalidState();
        await c.query(
          'SELECT id FROM lumora.inventory_units WHERE product_id=$1 ORDER BY id FOR UPDATE',
          [r.product_id],
        );
        const { rows: units } = await c.query<Assignment>(
          'SELECT id,unit_id,allocation_state,handed_over_at,returned_at FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id,id FOR UPDATE',
          [id],
        );
        const u = units.find((unit) => unit.id === assignment);
        if (!u) throw new AuthError(404, 'NOT_FOUND');
        if (units.length !== r.quantity || !u.handed_over_at)
          throw invalidState();
        const evidence = await c.query(
          "SELECT id FROM lumora.media_objects WHERE id=$1 AND kind='EVIDENCE' AND NOT archived FOR SHARE",
          [input.evidence_id],
        );
        if (!evidence.rowCount) throw new AuthError(400, 'INVALID_EVIDENCE');
        let status = r.status;
        switch (input.action) {
          case 'receive': {
            if (
              r.status !== 'ON_RENT' ||
              u.allocation_state !== 'HANDED_OVER' ||
              u.returned_at
            )
              throw invalidState();
            await validateTime(c, input.occurred_at, u.handed_over_at);
            await c.query(
              "UPDATE lumora.reservation_units SET returned_at=$2,allocation_state='RETURNED_PENDING_INSPECTION' WHERE id=$1",
              [assignment, input.occurred_at],
            );
            if (
              units.every((unit) => unit.id === assignment || unit.returned_at)
            )
              status = 'RETURNED';
            await c.query(
              'INSERT INTO lumora.return_receipts(reservation_unit_id,receiver,evidence_id,actor_id,reason,previous_status,next_status) VALUES($1,$2,$3,$4,$5,$6,$7)',
              [
                assignment,
                input.receiver,
                input.evidence_id,
                actor,
                input.reason,
                r.status,
                status,
              ],
            );
            break;
          }
          case 'inspect': {
            if (
              u.allocation_state !== 'RETURNED_PENDING_INSPECTION' ||
              !u.returned_at
            )
              throw invalidState();
            await validateTime(c, input.occurred_at, u.returned_at);
            const item = randomUUID();
            if (
              !(
                await c.query(
                  'SELECT id FROM lumora.return_items WHERE reservation_unit_id=$1',
                  [assignment],
                )
              ).rowCount
            ) {
              await c.query(
                'INSERT INTO lumora.return_items(id,reservation_unit_id,returned_at,inspected_at,inspector_id,condition,notes,evidence_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
                [
                  item,
                  assignment,
                  u.returned_at,
                  input.occurred_at,
                  actor,
                  input.condition,
                  input.notes,
                  input.evidence_id,
                ],
              );
            } else throw invalidState();
            if (input.damage) {
              await c.query(
                'INSERT INTO lumora.unit_damages(return_item_id,description,estimated_cost) VALUES($1,$2,$3)',
                [item, input.damage.description, input.damage.estimated_cost],
              );
            } else {
              await c.query(
                "UPDATE lumora.reservation_units SET inspection_cleared_at=$2,allocation_state='CLEARED' WHERE id=$1",
                [assignment, input.occurred_at],
              );
            }
            await c.query(
              'UPDATE lumora.inventory_units SET condition=$2,version=version+1,updated_at=clock_timestamp() WHERE id=$1',
              [u.unit_id, input.condition],
            );
            break;
          }
          case 'review-damage':
          case 'close-repair': {
            const item = (
              await c.query(
                `SELECT i.id,i.inspected_at,rv.return_item_id reviewed,rc.return_item_id repaired
               FROM lumora.return_items i JOIN lumora.unit_damages d ON d.return_item_id=i.id
               LEFT JOIN lumora.unit_damage_reviews rv ON rv.return_item_id=i.id
               LEFT JOIN lumora.unit_repair_closures rc ON rc.return_item_id=i.id WHERE i.reservation_unit_id=$1`,
                [assignment],
              )
            ).rows[0];
            if (!item) throw invalidState();
            if (input.action === 'review-damage') {
              if (item.reviewed) throw invalidState();
              const { rows } = await c.query<{ total: string }>(
                `SELECT coalesce(sum(rv.final_cost),0)::text total
                 FROM lumora.unit_damage_reviews rv JOIN lumora.return_items i ON i.id=rv.return_item_id
                 JOIN lumora.reservation_units u ON u.id=i.reservation_unit_id WHERE u.reservation_id=$1`,
                [id],
              );
              if (BigInt(rows[0]!.total) + BigInt(input.final_cost) > MAX_MONEY)
                throw new AuthError(400, 'INVALID_REQUEST');
              await c.query(
                'INSERT INTO lumora.unit_damage_reviews(return_item_id,final_cost,evidence_id,actor_id,reason) VALUES($1,$2,$3,$4,$5)',
                [
                  item.id,
                  input.final_cost,
                  input.evidence_id,
                  actor,
                  input.reason,
                ],
              );
            } else {
              if (
                item.repaired ||
                u.allocation_state !== 'RETURNED_PENDING_INSPECTION'
              )
                throw invalidState();
              await validateTime(c, input.occurred_at, item.inspected_at);
              await c.query(
                'INSERT INTO lumora.unit_repair_closures(return_item_id,cleared_at,evidence_id,actor_id,reason) VALUES($1,$2,$3,$4,$5)',
                [
                  item.id,
                  input.occurred_at,
                  input.evidence_id,
                  actor,
                  input.reason,
                ],
              );
              await c.query(
                "UPDATE lumora.reservation_units SET inspection_cleared_at=$2,allocation_state='CLEARED' WHERE id=$1",
                [assignment, input.occurred_at],
              );
              await c.query(
                "UPDATE lumora.inventory_units SET condition='GOOD',version=version+1,updated_at=clock_timestamp() WHERE id=$1",
                [u.unit_id],
              );
            }
            break;
          }
        }
        return finish(status);
      });
    },
  };
}
