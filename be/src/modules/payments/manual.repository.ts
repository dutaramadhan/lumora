import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import {
  createAllocationService,
  type AllocationTransaction,
} from '../inventory/allocation.service.js';
import { readPaymentSummary } from './payment.repository.js';
import { providerRefundMethods } from './refund.verification.js';
import {
  fingerprint,
  type ManualReceipt,
  type RefundRequest,
  type ManualRefundProof,
} from './manual.validation.js';

interface PaymentRow {
  id: string;
  reservation_id: string;
  source: string;
  kind: string;
  status: string;
  amount: string;
  provider_order_id: string | null;
  provider_transaction_id: string | null;
  merchant_id: string | null;
  method: string | null;
  received_at: string | null;
  verified_at: string | null;
}
interface RefundRow {
  id: string;
  payment_id: string;
  source: 'MANUAL' | 'MIDTRANS';
  status: string;
  amount: string;
  method: string | null;
  reference: string | null;
  provider_refund_id: string | null;
  refunded_at: string | null;
  verification_reference: string | null;
  verification_evidence_id: string | null;
  verified_by: string | null;
  verified_at: string | null;
}
const iso = (value: string | null) =>
  value?.replace(' ', 'T').replace(/\+00(?::00)?$/, 'Z') ?? null;
const paymentDto = (p: PaymentRow) => ({
  id: p.id,
  reservation_id: p.reservation_id,
  source: p.source,
  kind: p.kind,
  status: p.status,
  amount: p.amount,
  currency: 'IDR' as const,
  received_at: iso(p.received_at),
  verified_at: iso(p.verified_at),
});
const refundDto = (r: RefundRow) => ({
  id: r.id,
  payment_id: r.payment_id,
  source: r.source,
  status: r.status,
  amount: r.amount,
  currency: 'IDR' as const,
  refunded_at: iso(r.refunded_at),
  verified_at: iso(r.verified_at),
  verified_by: r.verified_by,
});

export function createManualFinanceRepository(
  pool: Pool,
  allocator = createAllocationService(pool),
) {
  async function authorize(
    client: PoolClient,
    session: AdminSession,
    owner: boolean,
  ) {
    await client.query('SELECT id FROM lumora.users WHERE id=$1 FOR SHARE', [
      session.user_id,
    ]);
    const row = (
      await client.query(
        `SELECT u.role,s.csrf_token FROM lumora.users u JOIN lumora.admin_sessions s ON s.user_id=u.id WHERE u.id=$1 AND u.is_active AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF s`,
        [session.user_id, session.token_hash],
      )
    ).rows[0];
    if (!row || row.csrf_token !== session.csrf_token)
      throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
    if (
      (owner && row.role !== 'OWNER') ||
      !['ADMIN', 'OWNER'].includes(row.role)
    )
      throw new AuthError(403, 'ACCESS_DENIED');
  }
  async function locked<T>(
    session: AdminSession,
    id: string,
    owner: boolean,
    work: (
      tx: AllocationTransaction,
      r: { status: string; initial_payment: string },
    ) => Promise<T>,
  ) {
    const parent = (
      await pool.query(
        'SELECT product_id FROM lumora.reservations WHERE id=$1',
        [id],
      )
    ).rows[0];
    if (!parent) throw new AuthError(404, 'NOT_FOUND');
    return allocator.withProduct(parent.product_id, async (tx) => {
      await authorize(tx.client, session, owner);
      const r = (
        await tx.client.query(
          "SELECT status,pricing_snapshot->>'initial_payment' initial_payment FROM lumora.reservations WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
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
      return work(tx, r);
    });
  }
  async function parent(paymentId: string) {
    const p = (
      await pool.query<PaymentRow>(
        'SELECT * FROM lumora.payments WHERE id=$1',
        [paymentId],
      )
    ).rows[0];
    if (!p) throw new AuthError(404, 'NOT_FOUND');
    return p;
  }
  async function evidence(client: PoolClient, id: string | null) {
    if (!id) return;
    if (
      !(
        await client.query(
          "SELECT id FROM lumora.media_objects WHERE id=$1 AND kind='EVIDENCE' AND NOT archived FOR SHARE",
          [id],
        )
      ).rowCount
    )
      throw new AuthError(400, 'INVALID_EVIDENCE');
  }
  async function past(client: PoolClient, time: string) {
    if (
      !(
        await client.query('SELECT $1::timestamptz<=clock_timestamp() valid', [
          time,
        ])
      ).rows[0].valid
    )
      throw new AuthError(400, 'INVALID_REQUEST');
  }
  async function audit(
    client: PoolClient,
    session: AdminSession,
    action: string,
    id: string,
  ) {
    await client.query(
      "INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id) VALUES($1,$2,$3,'PAYMENT',$4)",
      [randomUUID(), session.user_id, action, id],
    );
  }
  async function event(
    client: PoolClient,
    session: AdminSession,
    paymentId: string,
    marker: string,
    source: 'MANUAL' | 'REFUND',
    outcome: string,
    reason: string,
  ) {
    await client.query(
      'INSERT INTO lumora.payment_events(id,payment_id,event_digest,source,outcome,reason_code,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(payment_id,event_digest) DO NOTHING',
      [
        randomUUID(),
        paymentId,
        fingerprint(marker),
        source,
        outcome,
        reason,
        session.user_id,
      ],
    );
  }
  async function refund(client: PoolClient, paymentId: string, id: string) {
    const row = (
      await client.query<RefundRow>(
        'SELECT * FROM lumora.payment_refunds WHERE id=$1 AND payment_id=$2 FOR UPDATE',
        [id, paymentId],
      )
    ).rows[0];
    if (!row) throw new AuthError(404, 'NOT_FOUND');
    return row;
  }
  async function command(
    client: PoolClient,
    session: AdminSession,
    scope: 'REFUND_VERIFY' | 'REFUND_CANCEL',
    key: string,
    request: string,
    id: string,
    reason: string | null = null,
  ) {
    const existing = (
      await client.query(
        'SELECT refund_id,request_digest FROM lumora.financial_command_keys WHERE scope=$1 AND key_digest=$2',
        [scope, fingerprint(key)],
      )
    ).rows[0];
    if (existing) {
      if (existing.refund_id !== id || existing.request_digest !== request)
        throw new AuthError(409, 'IDEMPOTENCY_KEY_REUSED');
      return true;
    }
    await client.query(
      'INSERT INTO lumora.financial_command_keys(scope,key_digest,request_digest,refund_id,actor_id,reason) VALUES($1,$2,$3,$4,$5,$6)',
      [scope, fingerprint(key), request, id, session.user_id, reason],
    );
    return false;
  }
  return {
    async checkSchema() {
      if (
        !(
          await pool.query(
            "SELECT to_regclass('lumora.financial_command_keys') ready",
          )
        ).rows[0].ready
      )
        throw new Error('Manual finance migration required');
    },
    async receipt(
      session: AdminSession,
      id: string,
      input: ManualReceipt,
      key: string,
    ) {
      return locked(session, id, false, async (tx, r) => {
        const { client } = tx,
          keyHash = fingerprint(key),
          request = fingerprint({ reservation: id, ...input });
        const existing = (
          await client.query<PaymentRow & { request_digest: string }>(
            "SELECT * FROM lumora.payments WHERE command_scope='MANUAL_RENTAL_PAYMENT' AND key_digest=$1",
            [keyHash],
          )
        ).rows[0];
        if (existing) {
          if (
            existing.reservation_id !== id ||
            existing.request_digest !== request
          )
            throw new AuthError(409, 'IDEMPOTENCY_KEY_REUSED');
          return {
            payment: paymentDto(existing),
            balance: await readPaymentSummary(client, id),
            replayed: true,
          };
        }
        await past(client, input.received_at);
        await evidence(client, input.evidence_id);
        if (
          (
            await client.query(
              "SELECT id FROM lumora.payments WHERE source='MANUAL' AND reservation_id=$1 AND ((method=$2 AND reference=$3) OR ($4::uuid IS NOT NULL AND evidence_id=$4))",
              [id, input.method, input.reference, input.evidence_id],
            )
          ).rowCount
        )
          throw new AuthError(409, 'MANUAL_RECEIPT_ALREADY_RECORDED');
        const before = await readPaymentSummary(client, id);
        let safe = false;
        if (before.review_attempts === '0') {
          if (!['AWAITING_PAYMENT', 'EXPIRED', 'CANCELLED'].includes(r.status))
            safe = true;
          else if (
            r.status === 'AWAITING_PAYMENT' &&
            BigInt(before.net_paid) + BigInt(input.amount) >=
              BigInt(r.initial_payment)
          ) {
            const uncertain = (
              await client.query(
                "SELECT p.id FROM lumora.payments p LEFT JOIN lumora.payment_initiations i ON i.payment_id=p.id WHERE p.reservation_id=$1 AND p.source='MIDTRANS' AND p.verified_at IS NULL AND i.state IS DISTINCT FROM 'COMPENSATED'",
                [id],
              )
            ).rowCount;
            safe = !uncertain && (await tx.confirmHeld(id));
          }
        }
        const paymentId = randomUUID();
        await client.query(
          `INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest,method,reference,created_by,received_at,evidence_id,receipt_reason)
      VALUES($1,$2,'MANUAL',$3,$4,'MANUAL_RENTAL_PAYMENT',$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            paymentId,
            id,
            input.kind,
            input.amount,
            keyHash,
            request,
            input.method,
            input.reference,
            session.user_id,
            input.received_at,
            input.evidence_id,
            input.reason,
          ],
        );
        const row = (
          await client.query<PaymentRow>(
            'UPDATE lumora.payments SET status=$2,verified_at=clock_timestamp(),verification_reference=$3 WHERE id=$1 RETURNING *',
            [
              paymentId,
              safe ? 'PAID' : 'PAID_NEEDS_REVIEW',
              'staff-confirmed:' + request,
            ],
          )
        ).rows[0]!;
        await event(
          client,
          session,
          paymentId,
          'manual:' + paymentId,
          'MANUAL',
          'VERIFIED',
          safe ? 'MANUAL_RECORDED' : 'REVIEW_REQUIRED',
        );
        await audit(
          client,
          session,
          safe ? 'MANUAL_PAYMENT_RECORDED' : 'MANUAL_PAYMENT_REVIEW_REQUIRED',
          paymentId,
        );
        return {
          payment: paymentDto(row),
          balance: await readPaymentSummary(client, id),
          replayed: false,
        };
      });
    },
    async request(
      session: AdminSession,
      paymentId: string,
      input: RefundRequest,
      key: string,
    ) {
      const original = await parent(paymentId);
      return locked(
        session,
        original.reservation_id,
        true,
        async ({ client }) => {
          const request = fingerprint({ payment_id: paymentId, ...input }),
            keyHash = fingerprint(key);
          const existing = (
            await client.query<RefundRow & { request_digest: string }>(
              'SELECT * FROM lumora.payment_refunds WHERE key_digest=$1',
              [keyHash],
            )
          ).rows[0];
          if (existing) {
            if (
              existing.payment_id !== paymentId ||
              existing.request_digest !== request
            )
              throw new AuthError(409, 'IDEMPOTENCY_KEY_REUSED');
            return { refund: refundDto(existing), replayed: true };
          }
          const p = (
            await client.query<PaymentRow>(
              'SELECT * FROM lumora.payments WHERE id=$1',
              [paymentId],
            )
          ).rows[0]!;
          if (
            !['PAID', 'PAID_NEEDS_REVIEW'].includes(p.status) ||
            !p.verified_at
          )
            throw new AuthError(409, 'VERIFIED_RECEIPT_REQUIRED');
          if (
            input.source === 'MIDTRANS' &&
            (p.source !== 'MIDTRANS' ||
              !p.merchant_id ||
              !p.provider_transaction_id)
          )
            throw new AuthError(409, 'PROVIDER_REFUND_MISMATCH');
          if (
            input.source === 'MIDTRANS' &&
            (!p.method || !providerRefundMethods.includes(p.method))
          )
            throw new AuthError(409, 'PROVIDER_REFUND_UNSUPPORTED');
          const providerId =
            input.source === 'MIDTRANS'
              ? 'midtrans:' + p.merchant_id + ':' + input.provider_refund_id
              : null;
          if (
            providerId &&
            (
              await client.query(
                'SELECT id FROM lumora.payment_refunds WHERE provider_refund_id=$1',
                [providerId],
              )
            ).rowCount
          )
            throw new AuthError(409, 'REFUND_ALREADY_RECORDED');
          await evidence(client, input.evidence_id);
          const allocated = (
            await client.query(
              "SELECT coalesce(sum(amount),0)::text total FROM lumora.payment_refunds WHERE payment_id=$1 AND status IN ('PENDING','VERIFIED')",
              [paymentId],
            )
          ).rows[0].total as string;
          if (BigInt(allocated) + BigInt(input.amount) > BigInt(p.amount))
            throw new AuthError(409, 'REFUND_LIMIT_EXCEEDED');
          const id = randomUUID();
          const row = (
            await client.query<RefundRow>(
              `INSERT INTO lumora.payment_refunds(id,payment_id,amount,source,key_digest,request_digest,requested_by,approved_by,reason,method,reference,provider_refund_id,evidence_id)
     VALUES($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11,$12) RETURNING *`,
              [
                id,
                paymentId,
                input.amount,
                input.source,
                keyHash,
                request,
                session.user_id,
                input.reason,
                input.method,
                input.reference,
                providerId,
                input.evidence_id,
              ],
            )
          ).rows[0]!;
          await event(
            client,
            session,
            paymentId,
            'refund-request:' + id,
            'REFUND',
            'RECEIVED',
            'REFUND_RECORDED',
          );
          await audit(client, session, 'REFUND_AUTHORIZED', paymentId);
          return { refund: refundDto(row), replayed: false };
        },
      );
    },
    async snapshot(session: AdminSession, paymentId: string, id: string) {
      const original = await parent(paymentId);
      return locked(
        session,
        original.reservation_id,
        true,
        async ({ client }) => ({
          payment: (
            await client.query<PaymentRow>(
              'SELECT * FROM lumora.payments WHERE id=$1',
              [paymentId],
            )
          ).rows[0]!,
          refund: await refund(client, paymentId, id),
        }),
      );
    },
    async verify(
      session: AdminSession,
      paymentId: string,
      id: string,
      key: string,
      request: string,
      proof: ManualRefundProof | null,
    ) {
      const original = await parent(paymentId);
      return locked(
        session,
        original.reservation_id,
        true,
        async ({ client }) => {
          const r = await refund(client, paymentId, id);
          await command(client, session, 'REFUND_VERIFY', key, request, id);
          if (r.status === 'VERIFIED') {
            if (
              proof &&
              !(
                await client.query(
                  'SELECT id FROM lumora.payment_refunds WHERE id=$1 AND refunded_at=$2::timestamptz AND verification_reference=$3 AND verification_evidence_id IS NOT DISTINCT FROM $4::uuid',
                  [id, proof.refunded_at, proof.reference, proof.evidence_id],
                )
              ).rowCount
            )
              throw new AuthError(409, 'VERIFIED_REFUND_IMMUTABLE');
            return {
              refund: refundDto(r),
              balance: await readPaymentSummary(
                client,
                original.reservation_id,
              ),
              replayed: true,
            };
          }
          if (r.status !== 'PENDING')
            throw new AuthError(409, 'REFUND_ATTEMPT_CLOSED');
          if (!proof) throw new AuthError(409, 'REFUND_NOT_CONFIRMED');
          await past(client, proof.refunded_at);
          await evidence(client, proof.evidence_id);
          if (
            r.source === 'MANUAL' &&
            (
              await client.query(
                "SELECT id FROM lumora.payment_refunds WHERE payment_id=$1 AND id<>$2 AND status='VERIFIED' AND source='MANUAL' AND ((method=$3 AND verification_reference=$4) OR ($5::uuid IS NOT NULL AND verification_evidence_id=$5))",
                [paymentId, id, r.method, proof.reference, proof.evidence_id],
              )
            ).rowCount
          )
            throw new AuthError(409, 'REFUND_PROOF_ALREADY_RECORDED');
          const row = (
            await client.query<RefundRow>(
              "UPDATE lumora.payment_refunds SET status='VERIFIED',refunded_at=$2,verified_at=clock_timestamp(),verification_reference=$3,verification_evidence_id=$4,verified_by=$5 WHERE id=$1 RETURNING *",
              [
                id,
                proof.refunded_at,
                proof.reference,
                proof.evidence_id,
                session.user_id,
              ],
            )
          ).rows[0]!;
          await event(
            client,
            session,
            paymentId,
            'refund-verified:' + id,
            'REFUND',
            'VERIFIED',
            'REFUND_RECORDED',
          );
          await audit(client, session, 'REFUND_VERIFIED', paymentId);
          return {
            refund: refundDto(row),
            balance: await readPaymentSummary(client, original.reservation_id),
            replayed: false,
          };
        },
      );
    },
    async cancel(
      session: AdminSession,
      paymentId: string,
      id: string,
      key: string,
      reason: string,
    ) {
      const original = await parent(paymentId);
      return locked(
        session,
        original.reservation_id,
        true,
        async ({ client }) => {
          const r = await refund(client, paymentId, id),
            replayed = await command(
              client,
              session,
              'REFUND_CANCEL',
              key,
              fingerprint({ id, reason }),
              id,
              reason,
            );
          if (r.source !== 'MANUAL')
            throw new AuthError(409, 'PROVIDER_REFUND_RECONCILIATION_REQUIRED');
          if (r.status === 'CANCELLED' && replayed)
            return { refund: refundDto(r), replayed: true };
          if (r.status !== 'PENDING')
            throw new AuthError(409, 'REFUND_ATTEMPT_CLOSED');
          const row = (
            await client.query<RefundRow>(
              "UPDATE lumora.payment_refunds SET status='CANCELLED' WHERE id=$1 RETURNING *",
              [id],
            )
          ).rows[0]!;
          await event(
            client,
            session,
            paymentId,
            'refund-cancel:' + id,
            'REFUND',
            'IGNORED',
            'REFUND_RECORDED',
          );
          await audit(client, session, 'MANUAL_REFUND_CANCELLED', paymentId);
          return { refund: refundDto(row), replayed: false };
        },
      );
    },
    async failed(
      session: AdminSession,
      paymentId: string,
      id: string,
      reason: 'MISMATCH' | 'VERIFICATION_FAILED',
    ) {
      const original = await parent(paymentId);
      await locked(
        session,
        original.reservation_id,
        true,
        async ({ client }) => {
          await refund(client, paymentId, id);
          await event(
            client,
            session,
            paymentId,
            'refund-check:' + id + ':' + reason,
            'REFUND',
            'REJECTED',
            reason,
          );
          await audit(
            client,
            session,
            'REFUND_VERIFICATION_UNRESOLVED',
            paymentId,
          );
        },
      );
    },
  };
}
