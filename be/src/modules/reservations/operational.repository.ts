import type { Pool, PoolClient } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import {
  allocationQueries,
  type SchedulingFixture,
} from '../inventory/allocation.repository.js';
import { requireSchedulingPolicy } from '../inventory/allocation.service.js';
import { readPaymentSummary } from '../payments/payment.repository.js';
import {
  cursorScope,
  decodeCursor,
  encodeCursor,
  utc,
  type ReservationFilter,
  type MonthFilter,
} from './operational.validation.js';

const deposit = (expected: string) => ({
  available: false,
  expected_amount: expected,
  state: null,
  collected: null,
  used: null,
  refunded: null,
  reason: 'DEPOSIT_LEDGER_SEPARATE_ENDPOINT',
});
const listColumns = `r.id,r.code,r.status,r.version,r.rental_start,r.rental_end,r.quantity,r.created_at,
 r.customer_name_snapshot customer_name,r.fulfillment,r.deposit_expected::text,
 t.rental_total::text,t.net_paid::text,t.outstanding::text,t.unresolved_received_funds::text,t.aggregate_payment_state,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',u.unit_id,'code',i.code,'allocation_state',u.allocation_state) ORDER BY u.unit_id)
 FROM lumora.reservation_units u JOIN lumora.inventory_units i ON i.id=u.unit_id WHERE u.reservation_id=r.id),'[]'::jsonb) units`;
const customerColumns = 'id,full_name,whatsapp_normalized AS whatsapp,email';
function customerPage(rows: Record<string, unknown>[], scope: string) {
  return {
    items: rows.slice(0, 25).map(({ created_at, ...row }) => ({
      ...row,
      created_at: utc(created_at as string),
    })),
    next_cursor: rows.length > 25 ? encodeCursor(rows[24]!, scope) : null,
  };
}
function listDto(row: Record<string, unknown>) {
  const { deposit_expected, ...rest } = row;
  return {
    ...rest,
    created_at: utc(row.created_at as string),
    deposit: deposit(deposit_expected as string),
  };
}
export function createOperationalRepository(
  pool: Pool,
  scheduling?: SchedulingFixture,
) {
  const policy = scheduling && { ...scheduling };
  async function read<T>(
    session: AdminSession,
    work: (c: PoolClient) => Promise<T>,
  ) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await c.query('SELECT id FROM lumora.users WHERE id=$1 FOR SHARE', [
        session.user_id,
      ]);
      const actor = (
        await c.query(
          `SELECT u.role,s.csrf_token FROM lumora.users u JOIN lumora.admin_sessions s ON s.user_id=u.id
         WHERE u.id=$1 AND u.is_active AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF s`,
          [session.user_id, session.token_hash],
        )
      ).rows[0];
      if (!actor || actor.csrf_token !== session.csrf_token)
        throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
      if (!['ADMIN', 'OWNER'].includes(actor.role))
        throw new AuthError(403, 'ACCESS_DENIED');
      const result = await work(c);
      await c.query('COMMIT');
      return result;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }
  async function clock(c: PoolClient) {
    return (
      await c.query(`WITH stamp AS(SELECT clock_timestamp() t)
      SELECT t::text server_time,(t AT TIME ZONE 'Asia/Jakarta')::date today,
       ((t AT TIME ZONE 'Asia/Jakarta')::date+1) tomorrow,
       date_trunc('month',t AT TIME ZONE 'Asia/Jakarta')::date month_start,
       (date_trunc('month',t AT TIME ZONE 'Asia/Jakarta')+interval '1 month')::date month_end FROM stamp`)
    ).rows[0] as {
      server_time: string;
      today: string;
      tomorrow: string;
      month_start: string;
      month_end: string;
    };
  }
  return {
    customers: (
      session: AdminSession,
      filter: {
        name: string | null;
        phone: string | null;
        after: string | null;
      },
    ) =>
      read(session, async (c) => {
        const { after: token, ...search } = filter;
        const scope = cursorScope('customers', search);
        const after = decodeCursor(token, scope);
        const { rows } = await c.query(
          `SELECT ${customerColumns},created_at FROM lumora.customers
           WHERE ($1::text IS NULL OR position(lower($1) in lower(full_name))>0)
             AND ($2::text IS NULL OR whatsapp_normalized=$2)
             AND ($3::timestamptz IS NULL OR (created_at,id)<($3::timestamptz,$4::uuid))
           ORDER BY created_at DESC,id DESC LIMIT 26`,
          [search.name, search.phone, after?.at ?? null, after?.id ?? null],
        );
        return customerPage(rows, scope);
      }),
    customerHistory: (
      session: AdminSession,
      id: string,
      token: string | null,
    ) =>
      read(session, async (c) => {
        const scope = cursorScope('customer-history', { id });
        const after = decodeCursor(token, scope);
        const customer = (
          await c.query(
            `SELECT ${customerColumns} FROM lumora.customers WHERE id=$1`,
            [id],
          )
        ).rows[0];
        if (!customer) throw new AuthError(404, 'NOT_FOUND');
        const { rows } = await c.query(
          `SELECT id,code,status,rental_start,rental_end,quantity,fulfillment,created_at
           FROM lumora.reservations WHERE customer_id=$1
           AND ($2::timestamptz IS NULL OR (created_at,id)<($2::timestamptz,$3::uuid))
           ORDER BY created_at DESC,id DESC LIMIT 26`,
          [id, after?.at ?? null, after?.id ?? null],
        );
        return { customer, ...customerPage(rows, scope) };
      }),
    async checkSchema() {
      const r = await pool.query(
        "SELECT to_regclass('lumora.reservation_events') IS NOT NULL AND to_regclass('lumora.reservation_payment_totals') IS NOT NULL ready",
      );
      if (!r.rows[0]?.ready)
        throw new Error('Operational reservation schema is required');
    },
    list: (session: AdminSession, f: ReservationFilter) =>
      read(session, async (c) => {
        const { after: token, ...filter } = f,
          scope = cursorScope('reservations', filter),
          after = decodeCursor(token, scope);
        const rows = (
          await c.query(
            `SELECT ${listColumns} FROM lumora.reservations r JOIN lumora.reservation_payment_totals t ON t.reservation_id=r.id
         WHERE ($1::text IS NULL OR r.status=$1) AND ($2::text IS NULL OR t.aggregate_payment_state=$2)
         AND ($3::text IS NULL OR r.code=$3) AND ($4::text IS NULL OR position(lower($4) in lower(r.customer_name_snapshot))>0)
         AND ($5::text IS NULL OR r.customer_whatsapp_snapshot=$5)
         AND ($6::uuid IS NULL OR EXISTS(SELECT 1 FROM lumora.reservation_units u WHERE u.reservation_id=r.id AND u.unit_id=$6))
         AND ($7::date IS NULL OR (r.rental_start<$8::date AND r.rental_end>$7::date))
         AND ($9::timestamptz IS NULL OR (r.created_at,r.id)<($9::timestamptz,$10::uuid))
         ORDER BY r.created_at DESC,r.id DESC LIMIT 26`,
            [
              f.status,
              f.payment_state,
              f.code,
              f.name,
              f.phone,
              f.unit,
              f.start,
              f.end,
              after?.at ?? null,
              after?.id ?? null,
            ],
          )
        ).rows;
        return {
          items: rows.slice(0, 25).map(listDto),
          next_cursor: rows.length > 25 ? encodeCursor(rows[24], scope) : null,
        };
      }),
    detail: (session: AdminSession, id: string, token: string | null) =>
      read(session, async (c) => {
        const row = (
          await c.query(
            `SELECT id,code,status,version,rental_start,rental_end,quantity,created_at,updated_at,hold_expires_at,
         customer_id,customer_name_snapshot,customer_whatsapp_snapshot,customer_email_snapshot,event_date,notes,
         fulfillment,delivery_address,preferred_time,pricing_snapshot,policy_snapshot,deposit_expected::text
         FROM lumora.reservations WHERE id=$1`,
            [id],
          )
        ).rows[0];
        if (!row) throw new AuthError(404, 'NOT_FOUND');
        const units = (
          await c.query(
            `SELECT u.id,u.unit_id,i.code,i.condition,i.is_active,u.allocation_state,u.handed_over_at,u.returned_at,u.inspection_cleared_at
         FROM lumora.reservation_units u JOIN lumora.inventory_units i ON i.id=u.unit_id WHERE u.reservation_id=$1 ORDER BY u.unit_id`,
            [id],
          )
        ).rows.map((u) => ({
          ...u,
          handed_over_at: utc(u.handed_over_at),
          returned_at: utc(u.returned_at),
          inspection_cleared_at: utc(u.inspection_cleared_at),
        }));
        const scope = cursorScope('reservation-timeline', { id }),
          after = decodeCursor(token, scope);
        const timeline = (
          await c.query(
            `WITH entries AS (
          SELECT r.id,r.created_at,'BOOKING_CREATED'::text kind,NULL::uuid actor_id,
           jsonb_build_object('original_period',jsonb_build_object('start',r.pricing_snapshot->>'rental_start','end',r.pricing_snapshot->>'rental_end')) context
           FROM lumora.reservations r WHERE r.id=$1
          UNION ALL SELECT e.id,e.created_at,'COMMAND',e.actor_id,
           jsonb_build_object('action',e.action,'reason',e.reason,'policy_reference',e.policy_reference,'before',e.before_state,'after',e.after_state)
           FROM lumora.reservation_events e WHERE e.reservation_id=$1
          UNION ALL SELECT e.id,e.created_at,'PAYMENT_EVENT',e.actor_id,
           jsonb_build_object('payment_id',e.payment_id,'source',e.source,'outcome',e.outcome,'reason_code',e.reason_code,'provider_status',e.provider_status)
           FROM lumora.payment_events e JOIN lumora.payments p ON p.id=e.payment_id WHERE p.reservation_id=$1
          UNION ALL SELECT a.id,a.occurred_at,'ACTIVITY',a.actor_id,jsonb_build_object('action',a.action)
           FROM lumora.activity_logs a WHERE a.object_type='RESERVATION' AND a.object_id=$1
         ) SELECT * FROM entries WHERE ($2::timestamptz IS NULL OR (created_at,kind,id)<($2::timestamptz,$3::text,$4::uuid))
         ORDER BY created_at DESC,kind DESC,id DESC LIMIT 51`,
            [id, after?.at ?? null, after?.kind ?? null, after?.id ?? null],
          )
        ).rows;
        return {
          reservation: {
            id: row.id,
            booking_code: row.code,
            status: row.status,
            version: row.version,
            rental_start: row.rental_start,
            rental_end: row.rental_end,
            quantity: row.quantity,
            created_at: utc(row.created_at),
            updated_at: utc(row.updated_at),
            hold_expires_at: utc(row.hold_expires_at),
          },
          customer: {
            id: row.customer_id,
            full_name: row.customer_name_snapshot,
            whatsapp: row.customer_whatsapp_snapshot,
            email: row.customer_email_snapshot,
            is_booking_snapshot: true,
          },
          event: { date: row.event_date, notes: row.notes },
          fulfillment: {
            type: row.fulfillment,
            address: row.delivery_address,
            preferred_time: utc(row.preferred_time),
          },
          agreement: {
            pricing_snapshot: row.pricing_snapshot,
            policy_snapshot: row.policy_snapshot,
            is_original_agreement: true,
          },
          allocations: units,
          payments: await readPaymentSummary(c, id),
          deposit: deposit(row.deposit_expected),
          timeline: {
            items: timeline
              .slice(0, 50)
              .map((e) => ({ ...e, created_at: utc(e.created_at) })),
            next_cursor:
              timeline.length > 50 ? encodeCursor(timeline[49], scope) : null,
          },
        };
      }),
    calendar: (session: AdminSession, f: MonthFilter) =>
      read(session, async (c) => {
        const { after: token, ...filter } = f,
          scope = cursorScope('unit-calendar', filter),
          after = decodeCursor(token, scope, true);
        const units = (
          await c.query(
            `SELECT i.id,i.code,i.condition,i.is_active,EXISTS(SELECT 1 FROM lumora.reservation_units u
         WHERE u.unit_id=i.id AND u.handed_over_at IS NOT NULL AND u.inspection_cleared_at IS NULL) unresolved_physical_history
         FROM lumora.inventory_units i WHERE ($1::uuid IS NULL OR i.id=$1) ORDER BY i.id`,
            [f.unit],
          )
        ).rows;
        if (f.unit && !units.length) throw new AuthError(404, 'NOT_FOUND');
        const rows = (
          await c.query(
            `WITH entries AS (
         SELECT u.id,u.unit_id,r.rental_start start_date,r.rental_end end_date,'BOOKING'::text kind,r.status,
          jsonb_build_object('reservation_id',r.id,'booking_code',r.code,'customer_name',r.customer_name_snapshot,'allocation_state',u.allocation_state) context
          FROM lumora.reservation_units u JOIN lumora.reservations r ON r.id=u.reservation_id
          WHERE r.status NOT IN ('CANCELLED','EXPIRED') AND u.allocation_state<>'RELEASED'
         UNION ALL SELECT m.id,m.unit_id,m.start_date,m.end_date,'MAINTENANCE',m.status,
          jsonb_build_object('reason',m.reason,'actor_id',m.created_by) FROM lumora.maintenance_blocks m WHERE m.status='ACTIVE'
        ) SELECT * FROM entries WHERE start_date<$2::date AND end_date>$1::date AND ($3::uuid IS NULL OR unit_id=$3)
         AND ($4::date IS NULL OR (start_date,kind,id)>($4::date,$5::text,$6::uuid)) ORDER BY start_date,kind,id LIMIT 101`,
            [
              f.start,
              f.end,
              f.unit,
              after?.at ?? null,
              after?.kind ?? null,
              after?.id ?? null,
            ],
          )
        ).rows;
        return {
          start: f.start,
          end: f.end,
          units,
          items: rows.slice(0, 100),
          next_cursor:
            rows.length > 100 ? encodeCursor(rows[99], scope, true) : null,
          is_availability: false,
          physical_readiness: 'NOT_ASSERTED',
        };
      }),
    dashboard: (session: AdminSession) =>
      read(session, async (c) => {
        const now = await clock(c),
          product = (
            await c.query(
              "SELECT id FROM lumora.products WHERE slug='standing-rotary-premium'",
            )
          ).rows[0];
        if (!product) throw new AuthError(404, 'NOT_FOUND');
        let availability: {
          available: boolean;
          quantity: number | null;
          reason: string | null;
          is_provisional: true;
        } = {
          available: false,
          quantity: null,
          reason: 'BUSINESS_CONFIGURATION_REQUIRED',
          is_provisional: true,
        };
        if (policy && process.env.NODE_ENV !== 'production') {
          const units = await allocationQueries(c, product.id).eligible(
            { start: now.today, end: now.tomorrow },
            requireSchedulingPolicy(policy),
          );
          availability = {
            available: true,
            quantity: units.length,
            reason: null,
            is_provisional: true,
          };
        }
        const counts = (
          await c.query(
            `SELECT (SELECT count(DISTINCT unit_id)::text FROM lumora.reservation_units WHERE handed_over_at IS NOT NULL AND returned_at IS NULL) on_rent_units,
         (SELECT count(*)::text FROM lumora.reservations WHERE rental_start>$1::date AND status IN ('AWAITING_PAYMENT','CONFIRMED','PREPARING','READY','ON_RENT')) future_bookings,
         (SELECT count(*)::text FROM lumora.reservations WHERE status='AWAITING_PAYMENT') awaiting_payment_bookings,
         (SELECT count(*)::text FROM lumora.payments WHERE status='PENDING') pending_payment_attempts,
         (SELECT count(DISTINCT u.unit_id)::text FROM lumora.reservation_units u JOIN lumora.reservations r ON r.id=u.reservation_id
          WHERE u.handed_over_at IS NOT NULL AND u.returned_at IS NULL AND r.rental_end<$1::date) overdue_units`,
            [now.today],
          )
        ).rows[0];
        const money = (
          await c.query(
            `SELECT coalesce(sum(p.amount) FILTER(WHERE p.status='PAID'),0)::text rental_receipts,
          coalesce(sum(p.amount) FILTER(WHERE p.status='PAID_NEEDS_REVIEW'),0)::text review_received
         FROM lumora.payments p WHERE p.received_at>=($1::date::timestamp AT TIME ZONE 'Asia/Jakarta')
         AND p.received_at<($2::date::timestamp AT TIME ZONE 'Asia/Jakarta')`,
            [now.month_start, now.month_end],
          )
        ).rows[0];
        const refunds = (
          await c.query(
            `SELECT coalesce(sum(f.amount) FILTER(WHERE p.status='PAID'),0)::text rental_refunds,
          coalesce(sum(f.amount) FILTER(WHERE p.status='PAID_NEEDS_REVIEW'),0)::text review_refunds
         FROM lumora.payment_refunds f JOIN lumora.payments p ON p.id=f.payment_id WHERE f.status='VERIFIED'
         AND f.refunded_at>=($1::date::timestamp AT TIME ZONE 'Asia/Jakarta') AND f.refunded_at<($2::date::timestamp AT TIME ZONE 'Asia/Jakarta')`,
            [now.month_start, now.month_end],
          )
        ).rows[0];
        const tasks: Record<string, unknown> = {};
        for (const [kind, predicate] of [
          [
            'handoffs',
            "r.rental_start=$1::date AND r.status IN ('CONFIRMED','PREPARING','READY') AND u.handed_over_at IS NULL AND u.allocation_state='RESERVED'",
          ],
          [
            'returns',
            'r.rental_end=$1::date AND u.handed_over_at IS NOT NULL AND u.returned_at IS NULL',
          ],
          [
            'deliveries',
            "(r.preferred_time AT TIME ZONE 'Asia/Jakarta')::date=$1::date AND r.fulfillment='DELIVERY' AND r.status IN ('CONFIRMED','PREPARING','READY') AND u.handed_over_at IS NULL AND u.allocation_state='RESERVED'",
          ],
        ] as const) {
          const rows = (
            await c.query(
              `SELECT r.id reservation_id,r.code booking_code,r.customer_name_snapshot customer_name,u.unit_id,i.code unit_code,r.status,r.rental_start,r.rental_end,r.fulfillment,r.preferred_time,
           count(*) OVER()::text total_count FROM lumora.reservations r JOIN lumora.reservation_units u ON u.reservation_id=r.id JOIN lumora.inventory_units i ON i.id=u.unit_id
           WHERE ${predicate} ORDER BY r.id,u.unit_id LIMIT 25`,
              [now.today],
            )
          ).rows;
          tasks[kind] = {
            items: rows.map((row) => ({
              reservation_id: row.reservation_id,
              booking_code: row.booking_code,
              customer_name: row.customer_name,
              unit_id: row.unit_id,
              unit_code: row.unit_code,
              status: row.status,
              rental_start: row.rental_start,
              rental_end: row.rental_end,
              fulfillment: row.fulfillment,
              preferred_time: utc(row.preferred_time),
            })),
            total_count: rows[0]?.total_count ?? '0',
            is_schedule: true,
            basis:
              kind === 'handoffs'
                ? 'OPERATIVE_START_DATE'
                : kind === 'returns'
                  ? 'EXCLUSIVE_END_DATE_BOUNDARY'
                  : 'AGREED_PREFERRED_TIME',
          };
        }
        return {
          server_time: utc(now.server_time),
          business_date: now.today,
          timezone: 'Asia/Jakarta',
          available_today: availability,
          ...counts,
          monthly_cash: {
            start: now.month_start,
            end: now.month_end,
            currency: 'IDR',
            ...money,
            ...refunds,
            net_rental_cash: (
              BigInt(money.rental_receipts) - BigInt(refunds.rental_refunds)
            ).toString(),
            excludes_deposits: true,
          },
          today_tasks: tasks,
          operational_events_available: false,
          deposit_ledger_available: false,
        };
      }),
  };
}
