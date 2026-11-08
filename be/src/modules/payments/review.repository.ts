import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import {
  createAllocationService,
  type AllocationTransaction,
} from '../inventory/allocation.service.js';
import { fingerprint } from './manual.validation.js';
import { readPaymentSummary } from './payment.repository.js';
import type { ResolutionInput } from './review.validation.js';

interface Receipt {
  id: string;
  source: string;
  status: string;
  kind: string;
  amount: string;
  verified_at: string | null;
  provider_order_id: string | null;
  merchant_id: string | null;
  provider_transaction_id: string | null;
  method: string | null;
  initiation_state: string | null;
}
interface Booking {
  id: string;
  code: string;
  status: string;
  version: number;
  product_id: string;
  rental_start: string;
  rental_end: string;
  quantity: number;
  initial_payment: string;
  original_period: boolean;
  future_period: boolean;
}
interface Unit {
  unit_id: string;
  allocation_state: string;
  handed_over_at: string | null;
}
const iso = (v: string) => v.replace(' ', 'T').replace(/\+00(?::00)?$/, 'Z');
const candidate = `EXISTS(SELECT 1 FROM lumora.payments p WHERE p.reservation_id=r.id AND p.status='PAID_NEEDS_REVIEW')
 OR EXISTS(SELECT 1 FROM lumora.payment_reconciliation_tasks t WHERE t.reservation_id=r.id AND t.state='REVIEW')
 OR EXISTS(SELECT 1 FROM lumora.payment_events e JOIN lumora.payments p ON p.id=e.payment_id WHERE p.reservation_id=r.id AND e.source<>'REVIEW' AND (e.outcome IN ('REJECTED','AMBIGUOUS','FAILED') OR e.reason_code='REVIEW_REQUIRED'))
 OR EXISTS(SELECT 1 FROM lumora.payment_review_resolutions x WHERE x.reservation_id=r.id)`;

export function createReviewRepository(
  pool: Pool,
  allocator = createAllocationService(pool),
) {
  async function authorize(client: PoolClient, session: AdminSession) {
    await client.query('SELECT id FROM lumora.users WHERE id=$1 FOR SHARE', [
      session.user_id,
    ]);
    const row = (
      await client.query(
        `SELECT u.role,s.csrf_token FROM lumora.users u JOIN lumora.admin_sessions s ON s.user_id=u.id
      WHERE u.id=$1 AND u.is_active AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF s`,
        [session.user_id, session.token_hash],
      )
    ).rows[0];
    if (!row || row.csrf_token !== session.csrf_token)
      throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
    if (row.role !== 'OWNER') throw new AuthError(403, 'ACCESS_DENIED');
  }
  async function read(client: PoolClient, id: string, requireCase = true) {
    const booking = (
      await client.query<Booking>(
        `SELECT id,code,status,version,product_id,rental_start,rental_end,quantity,pricing_snapshot->>'initial_payment' initial_payment,
      (rental_start::text=pricing_snapshot->>'rental_start' AND rental_end::text=pricing_snapshot->>'rental_end' AND quantity::text=pricing_snapshot->>'quantity') original_period,
      rental_start>=(clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date future_period FROM lumora.reservations WHERE id=$1`,
        [id],
      )
    ).rows[0];
    if (!booking) throw new AuthError(404, 'NOT_FOUND');
    const payments = (
      await client.query<Receipt>(
        `SELECT p.id,p.source,p.status,p.kind,p.amount,p.verified_at,p.provider_order_id,p.merchant_id,p.provider_transaction_id,p.method,i.state initiation_state
      FROM lumora.payments p LEFT JOIN lumora.payment_initiations i ON i.payment_id=p.id WHERE p.reservation_id=$1 ORDER BY p.id`,
        [id],
      )
    ).rows;
    const refunds = (
      await client.query(
        `SELECT f.id,f.payment_id,f.status,f.amount,f.verified_at,f.verified_by FROM lumora.payment_refunds f JOIN lumora.payments p ON p.id=f.payment_id WHERE p.reservation_id=$1 ORDER BY f.id`,
        [id],
      )
    ).rows;
    const units = (
      await client.query<Unit>(
        'SELECT unit_id,allocation_state,handed_over_at FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id,id',
        [id],
      )
    ).rows;
    const events = (
      await client.query(
        `SELECT e.id,e.payment_id,e.outcome,e.reason_code,e.provider_status,e.fraud_status,e.created_at FROM lumora.payment_events e JOIN lumora.payments p ON p.id=e.payment_id
      WHERE p.reservation_id=$1 AND e.source<>'REVIEW' ORDER BY e.created_at DESC,e.id DESC LIMIT 50`,
        [id],
      )
    ).rows;
    const eventHistory = (
      await client.query(
        `SELECT count(*)::text total,
      encode(sha256(convert_to(coalesce(string_agg(e.event_digest::text,',' ORDER BY e.id),''),'UTF8')),'hex') digest,
      coalesce(bool_or(e.outcome IN ('REJECTED','AMBIGUOUS','FAILED') OR e.reason_code='REVIEW_REQUIRED'),false) needs_review
      FROM lumora.payment_events e JOIN lumora.payments p ON p.id=e.payment_id WHERE p.reservation_id=$1 AND e.source<>'REVIEW'`,
        [id],
      )
    ).rows[0];
    const task =
      (
        await client.query(
          'SELECT state,attempts,last_reason,lease_token,updated_at FROM lumora.payment_reconciliation_tasks WHERE reservation_id=$1',
          [id],
        )
      ).rows[0] ?? null;
    // No wall-clock eligibility booleans in the optimistic token. Final guards recheck them.
    const agreement = { ...booking, future_period: undefined };
    const token = fingerprint({
      booking: agreement,
      payments,
      refunds,
      units,
      eventHistory,
      task,
    });
    const latest =
      (
        await client.query(
          `SELECT id,action,actor_id,reason,policy_reference,reference,evidence_id,after_digest,created_at FROM lumora.payment_review_resolutions
      WHERE reservation_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1`,
          [id],
        )
      ).rows[0] ?? null;
    const exists =
      payments.some((p) => p.status === 'PAID_NEEDS_REVIEW') ||
      task?.state === 'REVIEW' ||
      eventHistory.needs_review ||
      !!latest;
    if (requireCase && !exists)
      throw new AuthError(404, 'REVIEW_CASE_NOT_FOUND');
    return {
      booking,
      payments,
      refunds,
      units,
      events,
      eventHistory,
      task,
      token,
      latest,
      state: latest?.after_digest === token ? 'RESOLVED' : 'OPEN',
    };
  }
  type Snapshot = Awaited<ReturnType<typeof read>>;
  async function dto(client: PoolClient, snapshot: Snapshot) {
    const { booking: b, token, state, latest } = snapshot;
    return {
      reservation: {
        id: b.id,
        code: b.code,
        status: b.status,
        version: b.version,
        rental_start: b.rental_start,
        rental_end: b.rental_end,
        quantity: b.quantity,
      },
      state,
      state_token: token,
      balance: await readPaymentSummary(client, b.id),
      payments: snapshot.payments.map((p) => ({
        id: p.id,
        source: p.source,
        status: p.status,
        kind: p.kind,
        amount: p.amount,
        verified_at: p.verified_at && iso(p.verified_at),
      })),
      refunds: snapshot.refunds.map((f) => ({
        ...f,
        verified_at: f.verified_at && iso(f.verified_at),
      })),
      units: snapshot.units.map((u) => ({
        ...u,
        handed_over_at: u.handed_over_at && iso(u.handed_over_at),
      })),
      task: snapshot.task && {
        state: snapshot.task.state,
        attempts: snapshot.task.attempts,
        last_reason: snapshot.task.last_reason,
      },
      events: snapshot.events.map((e) => ({
        ...e,
        created_at: iso(e.created_at),
      })),
      events_truncated: BigInt(snapshot.eventHistory.total) > 50n,
      latest_resolution: latest && {
        id: latest.id,
        action: latest.action,
        actor_id: latest.actor_id,
        reason: latest.reason,
        policy_reference: latest.policy_reference,
        reference: latest.reference,
        evidence_id: latest.evidence_id,
        created_at: iso(latest.created_at),
      },
    };
  }
  async function locked<T>(
    session: AdminSession,
    id: string,
    work: (tx: AllocationTransaction, s: Snapshot) => Promise<T>,
  ) {
    const parent = (
      await pool.query(
        'SELECT product_id FROM lumora.reservations WHERE id=$1',
        [id],
      )
    ).rows[0];
    if (!parent) throw new AuthError(404, 'NOT_FOUND');
    return allocator.withProduct(parent.product_id, async (tx) => {
      await authorize(tx.client, session);
      await tx.client.query(
        'SELECT id FROM lumora.reservations WHERE id=$1 FOR UPDATE',
        [id],
      );
      await tx.client.query(
        'SELECT id FROM lumora.inventory_units WHERE product_id=$1 ORDER BY id FOR UPDATE',
        [parent.product_id],
      );
      await tx.client.query(
        'SELECT id FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id,id FOR UPDATE',
        [id],
      );
      await tx.client.query(
        'SELECT id FROM lumora.payments WHERE reservation_id=$1 ORDER BY id FOR UPDATE',
        [id],
      );
      await tx.client.query(
        'SELECT reservation_id FROM lumora.payment_reconciliation_tasks WHERE reservation_id=$1 FOR UPDATE',
        [id],
      );
      return work(tx, await read(tx.client, id));
    });
  }
  async function replay(
    client: PoolClient,
    id: string,
    key: string,
    request: string,
  ) {
    const row = (
      await client.query(
        'SELECT id,reservation_id,request_digest FROM lumora.payment_review_resolutions WHERE key_digest=$1',
        [fingerprint(key)],
      )
    ).rows[0];
    if (row && (row.reservation_id !== id || row.request_digest !== request))
      throw new AuthError(409, 'IDEMPOTENCY_KEY_REUSED');
    return row?.id as string | undefined;
  }
  const requestDigest = (id: string, input: ResolutionInput) =>
    fingerprint({ reservation_id: id, ...input });
  return {
    async checkSchema() {
      if (
        !(
          await pool.query(
            "SELECT to_regclass('lumora.payment_review_resolutions') ready",
          )
        ).rows[0].ready
      )
        throw new Error('Payment review migration required');
    },
    async list(session: AdminSession, after: string | null) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
        await authorize(client, session);
        const rows = (
          await client.query(
            `SELECT r.id FROM lumora.reservations r WHERE ($1::uuid IS NULL OR r.id>$1) AND (${candidate}) ORDER BY r.id LIMIT 26`,
            [after],
          )
        ).rows;
        const items = [];
        for (const row of rows.slice(0, 25)) {
          const detail = await dto(client, await read(client, row.id));
          items.push({
            reservation: detail.reservation,
            state: detail.state,
            state_token: detail.state_token,
            balance: detail.balance,
            task: detail.task,
            latest_resolution: detail.latest_resolution,
          });
        }
        await client.query('COMMIT');
        return {
          items,
          next_cursor: rows.length > 25 ? (rows[24]!.id as string) : null,
        };
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    },
    detail: (session: AdminSession, id: string) =>
      locked(session, id, ({ client }, s) => dto(client, s)),
    prepare: (
      session: AdminSession,
      id: string,
      input: ResolutionInput,
      key: string,
    ) =>
      locked(session, id, async ({ client }, s) => {
        const prior = await replay(client, id, key, requestDigest(id, input));
        if (!prior && (s.state !== 'OPEN' || s.token !== input.expected_token))
          throw new AuthError(409, 'REVIEW_CASE_CHANGED');
        return { snapshot: s, replayed: !!prior };
      }),
    async resolve(
      session: AdminSession,
      id: string,
      input: ResolutionInput,
      key: string,
    ) {
      return locked(session, id, async (tx, s) => {
        const { client } = tx,
          request = requestDigest(id, input),
          existing = await replay(client, id, key, request);
        if (existing)
          return {
            resolution_id: existing,
            replayed: true,
            case: await dto(client, s),
          };
        if (s.state !== 'OPEN' || s.token !== input.expected_token)
          throw new AuthError(409, 'REVIEW_CASE_CHANGED');
        if (
          input.evidence_id &&
          !(
            await client.query(
              "SELECT id FROM lumora.media_objects WHERE id=$1 AND kind='EVIDENCE' AND NOT archived FOR SHARE",
              [input.evidence_id],
            )
          ).rowCount
        )
          throw new AuthError(400, 'INVALID_EVIDENCE');
        const receipts = s.payments.filter(
          (p) =>
            p.verified_at && ['PAID', 'PAID_NEEDS_REVIEW'].includes(p.status),
        );
        if (!receipts.length)
          throw new AuthError(409, 'VERIFIED_RECEIPT_REQUIRED');
        // Unknown capabilities cannot be dismissed by a local operator command.
        if (
          s.payments.some(
            (p) =>
              !p.verified_at &&
              (p.source === 'MANUAL' || p.initiation_state !== 'COMPENSATED'),
          )
        )
          throw new AuthError(409, 'PAYMENT_RECONCILIATION_REQUIRED');
        if (s.task?.state === 'RUNNING')
          throw new AuthError(409, 'PAYMENT_RECONCILIATION_REQUIRED');
        if (s.refunds.some((f) => f.status === 'PENDING'))
          throw new AuthError(409, 'REFUND_PENDING');
        if (input.action === 'REFUND') {
          for (const p of receipts) {
            const refunded = s.refunds
              .filter((f) => f.payment_id === p.id && f.status === 'VERIFIED')
              .reduce((sum, f) => sum + BigInt(f.amount), 0n);
            if (refunded !== BigInt(p.amount))
              throw new AuthError(409, 'VERIFIED_FULL_REFUND_REQUIRED');
          }
          // This outcome never cancels/releases a reservation. Operations owns it.
        } else {
          const b = s.booking;
          if (
            !b.original_period ||
            !b.future_period ||
            !['AWAITING_PAYMENT', 'EXPIRED', 'CONFIRMED'].includes(b.status) ||
            s.units.some((u) => u.handed_over_at)
          )
            throw new AuthError(409, 'REBOOK_NOT_ELIGIBLE');
          const balance = await readPaymentSummary(client, id);
          if (
            BigInt(balance.net_paid) +
              BigInt(balance.unresolved_received_funds) <
            BigInt(b.initial_payment)
          )
            throw new AuthError(409, 'INITIAL_PAYMENT_REQUIRED');
          await client.query(
            "UPDATE lumora.reservations SET status='CONFIRMED',version=version+1,updated_at=clock_timestamp() WHERE id=$1",
            [id],
          );
          // Same shared allocator as guest/maintenance; failure rolls back status and money.
          await tx.allocate(id);
          await client.query(
            "UPDATE lumora.payments SET status='PAID' WHERE reservation_id=$1 AND status='PAID_NEEDS_REVIEW'",
            [id],
          );
          await client.query(
            "UPDATE lumora.payment_reconciliation_tasks SET state='DONE',last_reason='CONFIRMED',next_run_at=NULL,lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE reservation_id=$1",
            [id],
          );
        }
        const resolution = randomUUID(),
          after = await read(client, id, false);
        await client.query(
          `INSERT INTO lumora.payment_review_resolutions(id,reservation_id,action,actor_id,reason,policy_reference,reference,evidence_id,key_digest,request_digest,before_digest,after_digest,context)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            resolution,
            id,
            input.action,
            session.user_id,
            input.reason,
            input.policy_reference,
            input.reference,
            input.evidence_id,
            fingerprint(key),
            request,
            s.token,
            after.token,
            JSON.stringify({
              payments: receipts.map((p) => p.id),
              refunds: s.refunds
                .filter((f) => f.status === 'VERIFIED')
                .map((f) => f.id),
              before: { status: s.booking.status, units: s.units },
              after: { status: after.booking.status, units: after.units },
            }),
          ],
        );
        for (const p of receipts)
          await client.query(
            "INSERT INTO lumora.payment_events(id,payment_id,event_digest,source,outcome,reason_code,actor_id) VALUES($1,$2,$3,'REVIEW','VERIFIED',$4,$5)",
            [
              randomUUID(),
              p.id,
              fingerprint(resolution + ':' + p.id),
              input.action === 'REFUND'
                ? 'REFUND_RECORDED'
                : 'VERIFIED_PAYMENT',
              session.user_id,
            ],
          );
        await client.query(
          "INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id) VALUES($1,$2,$3,'RESERVATION',$4)",
          [randomUUID(), session.user_id, 'PAYMENT_REVIEW_' + input.action, id],
        );
        return {
          resolution_id: resolution,
          replayed: false,
          case: await dto(client, await read(client, id)),
        };
      });
    },
  };
}
