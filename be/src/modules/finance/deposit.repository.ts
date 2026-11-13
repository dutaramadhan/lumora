import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthError, type AdminSession } from '../auth/auth.types.js';
import {
  createAllocationService,
  type AllocationTransaction,
} from '../inventory/allocation.service.js';
import { fingerprint } from '../payments/manual.validation.js';
import type {
  DepositCollection,
  DepositProof,
  DepositSettlement,
} from './deposit.validation.js';
interface Booking {
  id: string;
  status: string;
  deposit_expected: string;
  quantity: number;
}
interface Deposit {
  id: string;
  version: number;
}
const iso = (v: string) => v.replace(' ', 'T').replace(/\+00(?::00)?$/, 'Z');
function times(row: Record<string, unknown>) {
  const result = { ...row };
  for (const key of ['occurred_at', 'recorded_at', 'assessed_at', 'created_at'])
    if (typeof result[key] === 'string') result[key] = iso(result[key]);
  return result;
}
export function createDepositRepository(
  pool: Pool,
  allocator = createAllocationService(pool),
) {
  async function authorize(c: PoolClient, s: AdminSession) {
    await c.query('SELECT id FROM lumora.users WHERE id=$1 FOR SHARE', [
      s.user_id,
    ]);
    const a = (
      await c.query(
        'SELECT u.role,s.csrf_token FROM lumora.users u JOIN lumora.admin_sessions s ON s.user_id=u.id WHERE u.id=$1 AND u.is_active AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF s',
        [s.user_id, s.token_hash],
      )
    ).rows[0];
    if (!a || a.csrf_token !== s.csrf_token)
      throw new AuthError(401, 'AUTHENTICATION_REQUIRED');
    if (!['ADMIN', 'OWNER'].includes(a.role))
      throw new AuthError(403, 'ACCESS_DENIED');
  }
  async function locked<T>(
    s: AdminSession,
    id: string,
    work: (tx: AllocationTransaction, r: Booking) => Promise<T>,
  ) {
    const parent = (
      await pool.query(
        'SELECT product_id FROM lumora.reservations WHERE id=$1',
        [id],
      )
    ).rows[0];
    if (!parent) throw new AuthError(404, 'NOT_FOUND');
    return allocator.withProduct(parent.product_id, async (tx) => {
      await authorize(tx.client, s);
      const r = (
        await tx.client.query<Booking>(
          'SELECT id,status,deposit_expected::text,quantity FROM lumora.reservations WHERE id=$1 FOR UPDATE',
          [id],
        )
      ).rows[0]!;
      await tx.client.query(
        'SELECT id FROM lumora.inventory_units WHERE product_id=$1 ORDER BY id FOR UPDATE',
        [parent.product_id],
      );
      await tx.client.query(
        'SELECT id FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id,id FOR UPDATE',
        [id],
      );
      return work(tx, r);
    });
  }
  async function totals(c: PoolClient, r: Booking) {
    const row = (
      await c.query(
        'SELECT id,version,expected_amount::text,collected::text,used::text,refunded::text,held::text,claim_id,damage_assessed::text,damage_received::text,damage_outstanding::text,excess_damage::text FROM lumora.deposit_totals WHERE reservation_id=$1',
        [r.id],
      )
    ).rows[0];
    const d = row ?? {
      id: null,
      version: 0,
      expected_amount: r.deposit_expected,
      collected: '0',
      used: '0',
      refunded: '0',
      held: '0',
      claim_id: null,
      damage_assessed: null,
      damage_received: '0',
      damage_outstanding: null,
      excess_damage: null,
    };
    const status =
      d.collected === '0'
        ? 'NOT_COLLECTED'
        : d.held !== '0'
          ? 'HELD'
          : d.used === '0'
            ? 'REFUNDED'
            : d.used === d.collected
              ? 'FULLY_USED'
              : 'PARTIALLY_USED';
    const inspected = (
      await c.query(
        'SELECT coalesce(lumora.deposit_inspection_ready($1),false) ready',
        [r.id],
      )
    ).rows[0].ready as boolean;
    return {
      reservation_id: r.id,
      currency: 'IDR' as const,
      ...d,
      status,
      inspection_complete: inspected,
    };
  }
  async function ensure(c: PoolClient, r: Booking) {
    await c.query(
      'INSERT INTO lumora.deposits(id,reservation_id,expected_amount) VALUES($1,$2,$3) ON CONFLICT(reservation_id) DO NOTHING',
      [randomUUID(), r.id, r.deposit_expected],
    );
    return (
      await c.query<Deposit>(
        'SELECT id,version FROM lumora.deposits WHERE reservation_id=$1 FOR UPDATE',
        [r.id],
      )
    ).rows[0]!;
  }
  async function replay(
    c: PoolClient,
    s: AdminSession,
    r: Booking,
    key: string,
    request: string,
  ) {
    const row = (
      await c.query(
        'SELECT k.request_digest,k.result,d.reservation_id FROM lumora.deposit_command_keys k JOIN lumora.deposits d ON d.id=k.deposit_id WHERE actor_id=$1 AND key_digest=$2',
        [s.user_id, fingerprint(key)],
      )
    ).rows[0];
    if (!row) return null;
    if (row.request_digest !== request || row.reservation_id !== r.id)
      throw new AuthError(409, 'IDEMPOTENCY_KEY_REUSED');
    return row.result as Record<string, unknown>;
  }
  async function evidence(c: PoolClient, id: string) {
    if (
      !(
        await c.query(
          "SELECT 1 FROM lumora.media_objects WHERE id=$1 AND kind='EVIDENCE' AND NOT archived FOR SHARE",
          [id],
        )
      ).rowCount
    )
      throw new AuthError(400, 'INVALID_EVIDENCE');
  }
  async function proof(c: PoolClient, p: DepositProof) {
    await evidence(c, p.evidence_id);
    if (
      !(
        await c.query('SELECT $1::timestamptz<=clock_timestamp() valid', [
          p.occurred_at,
        ])
      ).rows[0].valid
    )
      throw new AuthError(400, 'INVALID_REQUEST');
  }
  async function inspection(c: PoolClient, id: string) {
    if (
      !(
        await c.query(
          'SELECT coalesce(lumora.deposit_inspection_ready($1),false) ready',
          [id],
        )
      ).rows[0].ready
    )
      throw new AuthError(409, 'INSPECTION_REQUIRED');
  }
  async function afterInspection(c: PoolClient, id: string, p: DepositProof) {
    if (
      !(
        await c.query(
          'SELECT coalesce($2::timestamptz>=max(i.inspected_at),false) valid FROM lumora.return_items i JOIN lumora.reservation_units u ON u.id=i.reservation_unit_id WHERE u.reservation_id=$1',
          [id, p.occurred_at],
        )
      ).rows[0].valid
    )
      throw new AuthError(400, 'INVALID_REQUEST');
  }
  async function movement(
    c: PoolClient,
    d: string,
    s: AdminSession,
    type: 'COLLECTED' | 'USED' | 'REFUNDED',
    p: DepositProof,
    reason: string,
  ) {
    await proof(c, p);
    if (
      type !== 'USED' &&
      (
        await c.query(
          'SELECT 1 FROM lumora.deposit_movements WHERE deposit_id=$1 AND movement_type=$2 AND ((method=$3 AND reference=$4) OR evidence_id=$5)',
          [d, type, p.method, p.reference, p.evidence_id],
        )
      ).rowCount
    )
      throw new AuthError(409, 'DEPOSIT_MOVEMENT_ALREADY_RECORDED');
    const id = randomUUID();
    await c.query(
      'INSERT INTO lumora.deposit_movements(id,deposit_id,movement_type,amount,method,reference,evidence_id,actor_id,reason,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [
        id,
        d,
        type,
        p.amount,
        p.method,
        p.reference,
        p.evidence_id,
        s.user_id,
        reason,
        p.occurred_at,
      ],
    );
    return id;
  }
  async function finish(
    c: PoolClient,
    r: Booking,
    d: Deposit,
    s: AdminSession,
    key: string,
    request: string,
    action: string,
    ids: string[],
  ) {
    await c.query('UPDATE lumora.deposits SET version=version+1 WHERE id=$1', [
      d.id,
    ]);
    await c.query(
      "INSERT INTO lumora.activity_logs(id,actor_id,action,object_type,object_id) VALUES($1,$2,$3,'DEPOSIT',$4)",
      [randomUUID(), s.user_id, action, d.id],
    );
    const result = { ledger: await totals(c, r), recorded_ids: ids };
    await c.query(
      'INSERT INTO lumora.deposit_command_keys(actor_id,key_digest,request_digest,deposit_id,result) VALUES($1,$2,$3,$4,$5)',
      [s.user_id, fingerprint(key), request, d.id, JSON.stringify(result)],
    );
    return result;
  }
  function version(d: Deposit, expected: number) {
    if (d.version !== expected)
      throw new AuthError(409, 'DEPOSIT_VERSION_CONFLICT');
  }
  return {
    async checkSchema() {
      if (
        !(
          await pool.query(
            "SELECT to_regclass('lumora.deposit_totals') IS NOT NULL AND to_regclass('lumora.return_items') IS NOT NULL AND to_regclass('lumora.deposit_command_keys') IS NOT NULL ready",
          )
        ).rows[0].ready
      )
        throw new Error('Deposit schema migration is required');
    },
    async read(
      s: AdminSession,
      id: string,
      page: number,
      size: number,
      kind: 'movements' | 'damage-receipts',
    ) {
      return locked(s, id, async ({ client: c }, r) => {
        const ledger = await totals(c, r);
        const rows =
          kind === 'movements'
            ? await c.query(
                'SELECT m.* FROM lumora.deposit_movements m JOIN lumora.deposits d ON d.id=m.deposit_id WHERE d.reservation_id=$1 ORDER BY m.recorded_at DESC,m.id DESC LIMIT $2 OFFSET $3',
                [id, size + 1, (page - 1) * size],
              )
            : await c.query(
                'SELECT p.* FROM lumora.damage_receipts p JOIN lumora.damage_claims a ON a.id=p.claim_id JOIN lumora.deposits d ON d.id=a.deposit_id WHERE d.reservation_id=$1 ORDER BY p.recorded_at DESC,p.id DESC LIMIT $2 OFFSET $3',
                [id, size + 1, (page - 1) * size],
              );
        const assessment = (
          await c.query(
            'SELECT c.* FROM lumora.damage_claims c JOIN lumora.deposits d ON d.id=c.deposit_id WHERE d.reservation_id=$1',
            [id],
          )
        ).rows[0];
        return {
          ledger,
          assessment: assessment ? times(assessment) : null,
          history: {
            kind,
            page,
            page_size: size,
            has_more: rows.rows.length > size,
            items: rows.rows.slice(0, size).map(times),
          },
        };
      });
    },
    async collect(
      s: AdminSession,
      id: string,
      input: DepositCollection,
      key: string,
    ) {
      return locked(s, id, async ({ client: c }, r) => {
        const hash = fingerprint({ action: 'COLLECT', reservation: id, input }),
          old = await replay(c, s, r, key, hash);
        if (old) return old;
        const d = await ensure(c, r);
        version(d, input.ledger_version);
        if (
          !['AWAITING_PAYMENT', 'CONFIRMED', 'PREPARING', 'READY'].includes(
            r.status,
          ) ||
          (
            await c.query(
              'SELECT 1 FROM lumora.reservation_units WHERE reservation_id=$1 AND handed_over_at IS NOT NULL',
              [id],
            )
          ).rowCount
        )
          throw new AuthError(409, 'DEPOSIT_COLLECTION_CLOSED');
        const entry = await movement(
          c,
          d.id,
          s,
          'COLLECTED',
          input.proof,
          input.reason,
        );
        return finish(c, r, d, s, key, hash, 'DEPOSIT_COLLECTED', [entry]);
      });
    },
    async settle(
      s: AdminSession,
      id: string,
      input: DepositSettlement,
      key: string,
    ) {
      return locked(s, id, async ({ client: c }, r) => {
        const hash = fingerprint({ action: 'SETTLE', reservation: id, input }),
          old = await replay(c, s, r, key, hash);
        if (old) return old;
        const d = await ensure(c, r);
        version(d, input.ledger_version);
        await inspection(c, id);
        // Physical review supplies the agreed per-unit amounts. Older inspection
        // records may lack a damage detail, so keep their existing settlement path.
        const physical = (
          await c.query<{ pending: boolean; total: string | null }>(
            `SELECT coalesce(bool_or(rv.return_item_id IS NULL),false) pending,
             sum(rv.final_cost)::text total
           FROM lumora.reservation_units u JOIN lumora.return_items i ON i.reservation_unit_id=u.id
           JOIN lumora.unit_damages d ON d.return_item_id=i.id
           LEFT JOIN lumora.unit_damage_reviews rv ON rv.return_item_id=d.return_item_id
           WHERE u.reservation_id=$1`,
            [id],
          )
        ).rows[0]!;
        if (
          physical.pending ||
          (physical.total !== null && physical.total !== input.damage_amount)
        )
          throw new AuthError(409, 'DAMAGE_ASSESSMENT_CONFLICT');
        if (input.used) await afterInspection(c, id, input.used);
        if (input.refunded) await afterInspection(c, id, input.refunded);
        const previous = (
          await c.query(
            'SELECT * FROM lumora.damage_claims WHERE deposit_id=$1',
            [d.id],
          )
        ).rows[0];
        if (
          previous &&
          (previous.amount !== input.damage_amount ||
            previous.assessment_reference !== input.assessment_reference ||
            previous.policy_reference !== input.policy_reference ||
            previous.evidence_id !== input.assessment_evidence_id)
        )
          throw new AuthError(409, 'DAMAGE_ASSESSMENT_CONFLICT');
        if (previous && !input.used && !input.refunded)
          throw new AuthError(409, 'INVALID_STATUS_TRANSITION');
        if (!previous) await evidence(c, input.assessment_evidence_id);
        const before = await totals(c, r),
          used = BigInt(input.used?.amount ?? '0'),
          refunded = BigInt(input.refunded?.amount ?? '0');
        if (
          used + refunded > BigInt(before.held) ||
          BigInt(before.used) + BigInt(before.damage_received) + used >
            BigInt(input.damage_amount)
        )
          throw new AuthError(409, 'DEPOSIT_BUDGET_EXCEEDED');
        if (!previous)
          await c.query(
            'INSERT INTO lumora.damage_claims(id,deposit_id,amount,assessment_reference,policy_reference,evidence_id,reason,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
            [
              randomUUID(),
              d.id,
              input.damage_amount,
              input.assessment_reference,
              input.policy_reference,
              input.assessment_evidence_id,
              input.reason,
              s.user_id,
            ],
          );
        const ids: string[] = [];
        if (input.used)
          ids.push(
            await movement(c, d.id, s, 'USED', input.used, input.reason),
          );
        if (input.refunded)
          ids.push(
            await movement(
              c,
              d.id,
              s,
              'REFUNDED',
              input.refunded,
              input.reason,
            ),
          );
        return finish(c, r, d, s, key, hash, 'DEPOSIT_SETTLED', ids);
      });
    },
    async damageReceipt(
      s: AdminSession,
      id: string,
      input: DepositCollection,
      key: string,
    ) {
      return locked(s, id, async ({ client: c }, r) => {
        const hash = fingerprint({
            action: 'DAMAGE_RECEIPT',
            reservation: id,
            input,
          }),
          old = await replay(c, s, r, key, hash);
        if (old) return old;
        const d = await ensure(c, r);
        version(d, input.ledger_version);
        await inspection(c, id);
        const before = await totals(c, r);
        if (!before.claim_id)
          throw new AuthError(409, 'DAMAGE_ASSESSMENT_REQUIRED');
        if (BigInt(input.proof.amount) > BigInt(before.damage_outstanding!))
          throw new AuthError(409, 'DAMAGE_BUDGET_EXCEEDED');
        await proof(c, input.proof);
        await afterInspection(c, id, input.proof);
        if (
          (
            await c.query(
              "SELECT 1 FROM lumora.damage_receipts WHERE claim_id=$1 AND ((method=$2 AND reference=$3) OR evidence_id=$4) UNION ALL SELECT 1 FROM lumora.deposit_movements WHERE deposit_id=$5 AND movement_type='COLLECTED' AND ((method=$2 AND reference=$3) OR evidence_id=$4)",
              [
                before.claim_id,
                input.proof.method,
                input.proof.reference,
                input.proof.evidence_id,
                d.id,
              ],
            )
          ).rowCount
        )
          throw new AuthError(409, 'DEPOSIT_MOVEMENT_ALREADY_RECORDED');
        const entry = randomUUID(),
          p = input.proof;
        await c.query(
          'INSERT INTO lumora.damage_receipts(id,claim_id,amount,method,reference,evidence_id,actor_id,reason,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [
            entry,
            before.claim_id,
            p.amount,
            p.method,
            p.reference,
            p.evidence_id,
            s.user_id,
            input.reason,
            p.occurred_at,
          ],
        );
        return finish(c, r, d, s, key, hash, 'DAMAGE_PAYMENT_RECORDED', [
          entry,
        ]);
      });
    },
  };
}
