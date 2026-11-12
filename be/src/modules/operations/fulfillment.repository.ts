import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import {
  createAllocationService,
  type AllocationTransaction,
} from '../inventory/allocation.service.js';
import { createAdminReservationRepository } from '../reservations/admin-reservation.repository.js';
import {
  readPaymentSummary,
  requireHandoffPayment,
} from '../payments/payment.repository.js';
import { fingerprint } from '../payments/manual.validation.js';
import { requireHandoffDeposit } from '../finance/deposit.gate.js';
import {
  handoffWindow,
  handoverRules,
  type FulfillmentAction,
  type FulfillmentCommand,
  type HandoffWindowFixture,
} from './fulfillment.validation.js';
interface Booking {
  id: string;
  code: string;
  status: string;
  version: number;
  quantity: number;
  product_id: string;
  rental_start: string;
  rental_end: string;
  fulfillment: 'PICKUP' | 'DELIVERY';
  delivery_address: string | null;
  preferred_time: string | null;
  dp_due: string;
  deposit_expected: string;
  customer_name_snapshot: string;
  customer_whatsapp_snapshot: string;
}
interface Assigned {
  id: string;
  unit_id: string;
  code: string;
  allocation_state: string;
  handed_over_at: string | null;
  returned_at: string | null;
  inspection_cleared_at: string | null;
  condition: string | null;
  is_active: boolean;
}
export interface FulfillmentFilter {
  start: string | null;
  end: string | null;
  status: string | null;
  method: string | null;
  page: number;
  size: number;
}
function utc(value: unknown) {
  return typeof value === 'string'
    ? value.replace(' ', 'T').replace(/\+00(?::00)?$/, 'Z')
    : value;
}
function instants(row: Record<string, unknown>) {
  const result = { ...row };
  for (const key of [
    'scheduled_at',
    'preferred_time',
    'created_at',
    'recorded_at',
    'occurred_at',
    'handed_over_at',
    'returned_at',
    'inspection_cleared_at',
  ])
    if (result[key] !== undefined) result[key] = utc(result[key]);
  return result;
}
export async function createFulfillmentRepository(
  pool: Pool,
  allocator = createAllocationService(pool),
  windowFixture?: HandoffWindowFixture,
) {
  const authority = createAdminReservationRepository(pool),
    window = windowFixture && { ...windowFixture };
  if (
    !(
      await pool.query(
        "SELECT to_regclass('lumora.deliveries') IS NOT NULL AND to_regclass('lumora.fulfillment_events') IS NOT NULL AND to_regclass('lumora.unit_movements') IS NOT NULL AND to_regclass('lumora.fulfillment_command_keys') IS NOT NULL ready",
      )
    ).rows[0].ready
  )
    throw new Error('Fulfillment schema migration is required');
  async function lock<T>(
    s: AdminSession,
    id: string,
    work: (
      tx: AllocationTransaction,
      r: Booking,
      units: Assigned[],
    ) => Promise<T>,
  ) {
    const product = await authority.product(id);
    return allocator.withProduct(product, async (tx) => {
      const c = tx.client;
      await authority.authorize(c, s);
      const r = (
        await c.query<Booking>(
          'SELECT id,code,status,version,quantity,product_id,rental_start,rental_end,fulfillment,delivery_address,preferred_time,dp_due::text,deposit_expected::text,customer_name_snapshot,customer_whatsapp_snapshot FROM lumora.reservations WHERE id=$1 FOR UPDATE',
          [id],
        )
      ).rows[0]!;
      await c.query(
        'SELECT id FROM lumora.inventory_units WHERE product_id=$1 ORDER BY id FOR UPDATE',
        [product],
      );
      const units = (
        await c.query<Assigned>(
          'SELECT u.id,u.unit_id,i.code,u.allocation_state,u.handed_over_at,u.returned_at,u.inspection_cleared_at,i.condition,i.is_active FROM lumora.reservation_units u JOIN lumora.inventory_units i ON i.id=u.unit_id WHERE u.reservation_id=$1 ORDER BY u.unit_id,u.id FOR UPDATE OF u',
          [id],
        )
      ).rows;
      await c.query(
        'SELECT id FROM lumora.payments WHERE reservation_id=$1 ORDER BY id FOR UPDATE',
        [id],
      );
      await c.query(
        'SELECT id FROM lumora.deposits WHERE reservation_id=$1 FOR UPDATE',
        [id],
      );
      return work(tx, r, units);
    });
  }
  async function delivery(c: PoolClient, r: Booking, s: AdminSession) {
    const old = (
      await c.query<{ id: string }>(
        'SELECT id FROM lumora.deliveries WHERE reservation_id=$1',
        [r.id],
      )
    ).rows[0];
    if (old) return old.id;
    const id = randomUUID();
    await c.query(
      'INSERT INTO lumora.deliveries(id,reservation_id,method,address,scheduled_at,created_by) VALUES($1,$2,$3,$4,$5,$6)',
      [
        id,
        r.id,
        r.fulfillment,
        r.delivery_address,
        r.preferred_time,
        s.user_id,
      ],
    );
    return id;
  }
  async function events(c: PoolClient, id: string, page: number, size: number) {
    const rows = (
      await c.query(
        'SELECT * FROM lumora.fulfillment_events WHERE reservation_id=$1 ORDER BY recorded_at DESC,id DESC LIMIT $2 OFFSET $3',
        [id, size + 1, (page - 1) * size],
      )
    ).rows;
    return {
      page,
      page_size: size,
      has_more: rows.length > size,
      items: rows.slice(0, size).map(instants),
    };
  }
  return {
    async list(s: AdminSession, f: FulfillmentFilter) {
      const product = await authority.product();
      return allocator.withProduct(product, async ({ client: c }) => {
        await authority.authorize(c, s);
        const rows = (
          await c.query(
            `SELECT r.id,r.code,r.status,r.version,r.quantity,r.fulfillment,r.rental_start,r.rental_end,r.customer_name_snapshot customer_name,r.preferred_time,d.id delivery_id,
  CASE WHEN r.fulfillment='DELIVERY' THEN coalesce((r.preferred_time AT TIME ZONE 'Asia/Jakarta')::date,r.rental_start) ELSE r.rental_start END scheduled_date
  FROM lumora.reservations r LEFT JOIN lumora.deliveries d ON d.reservation_id=r.id WHERE r.product_id=$1 AND ($2::text IS NULL OR r.status=$2) AND ($3::text IS NULL OR r.fulfillment=$3)
  AND r.status NOT IN ('AWAITING_PAYMENT','EXPIRED') AND ($4::date IS NULL OR (CASE WHEN r.fulfillment='DELIVERY' THEN coalesce((r.preferred_time AT TIME ZONE 'Asia/Jakarta')::date,r.rental_start) ELSE r.rental_start END >=$4 AND CASE WHEN r.fulfillment='DELIVERY' THEN coalesce((r.preferred_time AT TIME ZONE 'Asia/Jakarta')::date,r.rental_start) ELSE r.rental_start END <$5))
  ORDER BY scheduled_date,r.id LIMIT $6 OFFSET $7`,
            [
              product,
              f.status,
              f.method,
              f.start,
              f.end,
              f.size + 1,
              (f.page - 1) * f.size,
            ],
          )
        ).rows;
        return {
          items: rows.slice(0, f.size).map(instants),
          pagination: {
            page: f.page,
            page_size: f.size,
            has_more: rows.length > f.size,
          },
          is_availability: false,
        };
      });
    },
    read: (s: AdminSession, id: string, page: number, size: number) =>
      lock(s, id, async ({ client: c }, r, units) => {
        const d = (
          await c.query(
            'SELECT * FROM lumora.deliveries WHERE reservation_id=$1',
            [id],
          )
        ).rows[0];
        const movements = (
          await c.query(
            'SELECT * FROM lumora.unit_movements WHERE reservation_id=$1 ORDER BY reservation_unit_id,occurred_at,id',
            [id],
          )
        ).rows;
        const held = (
          await c.query(
            'SELECT coalesce((SELECT held FROM lumora.deposit_totals WHERE reservation_id=$1),0)::text held',
            [id],
          )
        ).rows[0].held;
        return {
          reservation: {
            id: r.id,
            code: r.code,
            status: r.status,
            version: r.version,
            quantity: r.quantity,
            dp_due: r.dp_due,
            rental_start: r.rental_start,
            rental_end: r.rental_end,
          },
          customer: {
            full_name: r.customer_name_snapshot,
            whatsapp: r.customer_whatsapp_snapshot,
          },
          fulfillment: {
            method: r.fulfillment,
            address: r.delivery_address,
            preferred_time: utc(r.preferred_time),
          },
          delivery: d ? instants(d) : null,
          units: units.map((u) => instants({ ...u })),
          movements: movements.map(instants),
          payments: await readPaymentSummary(c, id),
          deposit: { expected_amount: r.deposit_expected, held_amount: held },
          history: await events(c, id, page, size),
          physical_readiness: 'NOT_ASSERTED',
        };
      }),
    command: (
      s: AdminSession,
      id: string,
      action: FulfillmentAction,
      input: FulfillmentCommand,
      key: string,
    ) =>
      lock(s, id, async (tx, r, units) => {
        const c = tx.client,
          hash = fingerprint({ reservation_id: id, action, input }),
          keyHash = fingerprint(key);
        const replay = (
          await c.query<{
            request_digest: string;
            reservation_id: string;
            result: Record<string, unknown>;
          }>(
            'SELECT request_digest,reservation_id,result FROM lumora.fulfillment_command_keys WHERE actor_id=$1 AND key_digest=$2',
            [s.user_id, keyHash],
          )
        ).rows[0];
        if (replay) {
          if (replay.request_digest !== hash || replay.reservation_id !== id)
            throw new AuthError(409, 'IDEMPOTENCY_KEY_REUSED');
          return replay.result;
        }
        if (r.version !== input.version)
          throw new AuthError(409, 'RESERVATION_VERSION_CONFLICT');
        if (
          units.length !== r.quantity ||
          units.some(
            (u) =>
              u.allocation_state !== 'RESERVED' ||
              u.handed_over_at !== null ||
              u.returned_at !== null ||
              u.inspection_cleared_at !== null,
          )
        )
          throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
        let next: string, marker: string;
        let context: Record<string, unknown> = {
          assigned_unit_ids: units.map((u) => u.unit_id),
        };
        if (action === 'prepare') {
          if (r.status !== 'CONFIRMED')
            throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
          next = 'PREPARING';
          marker = 'PREPARED';
        } else if (action === 'ready') {
          if (r.status !== 'PREPARING')
            throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
          await tx.assertHandoff(
            id,
            units.map((u) => u.unit_id),
          );
          next = 'READY';
          marker = 'READY';
        } else {
          if (
            !(
              r.fulfillment === 'PICKUP'
                ? ['CONFIRMED', 'PREPARING', 'READY']
                : ['READY']
            ).includes(r.status)
          )
            throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
          if (
            input.units.length !== units.length ||
            input.units.some(
              (u) => !units.some((a) => a.id === u.reservation_unit_id),
            )
          )
            throw new AuthError(409, 'UNIT_ASSIGNMENT_CONFLICT');
          const policy = handoffWindow(window);
          for (const unit of input.units) {
            const valid = (
              await c.query(
                `SELECT $1::timestamptz<=clock_timestamp() AND ($1::timestamptz AT TIME ZONE 'Asia/Jakarta')::date >=$2::date AND ($1::timestamptz AT TIME ZONE 'Asia/Jakarta')::date <$5::date AND (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date >=$2::date AND (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date <$5::date AND ($1::timestamptz AT TIME ZONE 'Asia/Jakarta')::date BETWEEN $2::date-$3::integer AND $2::date+$4::integer AND (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date BETWEEN $2::date-$3::integer AND $2::date+$4::integer valid`,
                [
                  unit.occurred_at,
                  r.rental_start,
                  policy.before_start_days,
                  policy.after_start_days,
                  r.rental_end,
                ],
              )
            ).rows[0].valid;
            if (!valid) throw new AuthError(409, 'HANDOVER_WINDOW_INVALID');
            if (
              !(
                await c.query(
                  "SELECT id FROM lumora.media_objects WHERE id=$1 AND kind='EVIDENCE' AND NOT archived FOR SHARE",
                  [unit.evidence_id],
                )
              ).rowCount
            )
              throw new AuthError(400, 'INVALID_EVIDENCE');
          }
          await tx.assertHandoff(
            id,
            units.map((u) => u.unit_id),
            Object.fromEntries(
              input.units.map((u) => [
                units.find((a) => a.id === u.reservation_unit_id)!.unit_id,
                u.occurred_at,
              ]),
            ),
          );
          const money = await readPaymentSummary(c, id);
          if (
            money.review_attempts !== '0' ||
            money.unresolved_received_funds !== '0'
          )
            throw new AuthError(409, 'PAYMENT_REVIEW_REQUIRED');
          if (BigInt(money.net_paid) < BigInt(r.dp_due))
            throw new AuthError(409, 'PAYMENT_REQUIRED');
          const deposit = await requireHandoffDeposit(c, id);
          for (const unit of input.units) {
            await requireHandoffPayment(c, id, unit.occurred_at);
            await requireHandoffDeposit(c, id, unit.occurred_at);
          }
          context = {
            ...context,
            payment_rule: handoverRules.payment,
            policy_reference: handoverRules.reference,
            window_reference: policy.reference,
            net_paid: money.net_paid,
            minimum_paid: r.dp_due,
            deposit,
            skipped_statuses:
              r.status === 'CONFIRMED'
                ? ['PREPARING', 'READY']
                : r.status === 'PREPARING'
                  ? ['READY']
                  : [],
          };
          next = 'ON_RENT';
          marker = 'HANDED_OVER';
        }
        const deliveryId = await delivery(c, r, s),
          eventId = randomUUID();
        await c.query(
          'UPDATE lumora.reservations SET status=$2,version=version+1,updated_at=clock_timestamp() WHERE id=$1',
          [id, next],
        );
        await c.query(
          'INSERT INTO lumora.fulfillment_events(id,reservation_id,delivery_id,action,previous_status,next_status,actor_id,reason,context) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [
            eventId,
            id,
            deliveryId,
            marker,
            r.status,
            next,
            s.user_id,
            input.reason,
            JSON.stringify(context),
          ],
        );
        const movements: Record<string, unknown>[] = [];
        if (action === 'handover')
          for (const unit of input.units) {
            await c.query(
              "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at=$2 WHERE id=$1",
              [unit.reservation_unit_id, unit.occurred_at],
            );
            const movement = (
              await c.query(
                "INSERT INTO lumora.unit_movements(id,reservation_id,delivery_id,event_id,reservation_unit_id,movement_type,recipient,occurred_at,evidence_id,actor_id) VALUES($1,$2,$3,$4,$5,'HANDOVER',$6,$7,$8,$9) RETURNING *",
                [
                  randomUUID(),
                  id,
                  deliveryId,
                  eventId,
                  unit.reservation_unit_id,
                  unit.recipient,
                  unit.occurred_at,
                  unit.evidence_id,
                  s.user_id,
                ],
              )
            ).rows[0];
            movements.push(instants(movement));
          }
        await c.query(
          "INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id) VALUES($1,$2,$3,'RESERVATION',$4)",
          [randomUUID(), s.user_id, 'FULFILLMENT_' + marker, id],
        );
        const result = {
          reservation: {
            id,
            booking_code: r.code,
            status: next,
            version: r.version + 1,
          },
          delivery_id: deliveryId,
          event_id: eventId,
          movements,
        };
        await c.query(
          'INSERT INTO lumora.fulfillment_command_keys(actor_id,key_digest,request_digest,reservation_id,result) VALUES($1,$2,$3,$4,$5)',
          [s.user_id, keyHash, hash, id, JSON.stringify(result)],
        );
        return result;
      }),
  };
}
