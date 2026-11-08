import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import type { PoolClient } from 'pg';
import { createTestDatabase } from './database-harness.js';
import { createDatabase } from '../src/database/pool.js';
import { migrate, migrationsDirectory } from '../scripts/migration-runner.js';
import { quote } from '../src/modules/catalog/business-quote.js';
import { readPaymentSummary } from '../src/modules/payments/payment.repository.js';
import { createAllocationService } from '../src/modules/inventory/allocation.service.js';

const migration = '202611080001_payment_persistence.sql';
const product = '23000000-0000-4000-8000-000000000001',
  unit = '23000000-0000-4000-8000-000000000002';
const digest = () => createHash('sha256').update(randomUUID()).digest('hex');
const check = (code: string) => (error: unknown) =>
  !!error &&
  typeof error === 'object' &&
  'code' in error &&
  error.code === code;
async function fixture(total = '1001') {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url);
  const actor = randomUUID(),
    customer = randomUUID(),
    revision = randomUUID(),
    booking = randomUUID();
  try {
    await migrate(isolated.url);
    await db.pool.query(
      "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,'payment-fixture@example.test','not-a-login-credential','OWNER')",
      [actor],
    );
    await db.pool.query(
      "INSERT INTO lumora.customers(id,full_name,whatsapp_normalized) VALUES($1,'Synthetic finance guest','+628111111111')",
      [customer],
    );
    const terms = {
      rental: 'Synthetic only',
      deposit: 'Synthetic only',
      cancellation: 'Synthetic only',
      privacy: 'Synthetic only',
    };
    await db.pool.query(
      "INSERT INTO lumora.business_config_revisions(id,product_id,purpose,min_days,max_days,dp_percent,deposit_per_unit,pickup_enabled,terms,created_by) VALUES($1,$2,'SYNTHETIC',1,1,50,401,true,$3,$4)",
      [revision, product, terms, actor],
    );
    await db.pool.query(
      'UPDATE lumora.business_config_revisions SET sealed=true WHERE id=$1',
      [revision],
    );
    await db.pool.query(
      'INSERT INTO lumora.business_config_approvals(revision_id,product_id,approved_by) VALUES($1,$2,$3)',
      [revision, product, actor],
    );
    const pricing = quote(
      {
        purpose: 'SYNTHETIC',
        min_days: 1,
        max_days: 1,
        dp_percent: 50,
        deposit_per_unit: '401',
        pickup_enabled: true,
        rates: [{ days: 1, amount: total }],
        regions: [],
        terms,
      },
      revision,
      {
        rental_start: '2090-11-05',
        rental_end: '2090-11-06',
        quantity: 1,
        fulfillment: { method: 'PICKUP' },
        payment_choice: 'DP',
      },
    );
    const seed = await db.pool.connect();
    try {
      await seed.query('BEGIN');
      await seed.query(
        `WITH instant AS (SELECT clock_timestamp() stamp) INSERT INTO lumora.reservations(id,code,product_id,customer_id,customer_name_snapshot,customer_whatsapp_snapshot,rental_start,rental_end,quantity,status,created_at,hold_expires_at,event_date,fulfillment,configuration_version,pricing_snapshot,policy_snapshot)
        SELECT $1,$2,$3,$4,'Synthetic finance guest','+628111111111','2090-11-05','2090-11-06',1,'AWAITING_PAYMENT',stamp,stamp+interval '30 minutes','2090-11-05','PICKUP',$5,$6,$7 FROM instant`,
        [
          booking,
          `PAY-${booking}`,
          product,
          customer,
          revision,
          pricing,
          {
            schema_version: 1,
            configuration_version: revision,
            terms_version: revision,
            terms,
          },
        ],
      );
      await seed.query(
        "INSERT INTO lumora.reservation_units(id,product_id,reservation_id,unit_id,allocation_state) VALUES($1,$2,$3,$4,'HELD')",
        [randomUUID(), product, booking, unit],
      );
      await seed.query('COMMIT');
    } catch (error) {
      await seed.query('ROLLBACK');
      throw error;
    } finally {
      seed.release();
    }
    async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
      const client = await db.pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        await client.query(
          'SELECT id FROM lumora.reservations WHERE id=$1 FOR UPDATE',
          [booking],
        );
        const result = await work(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
    async function attempt(
      amount = '1001',
      kind = 'DP',
      source = 'MIDTRANS',
      key = digest(),
    ) {
      const id = randomUUID(),
        order = `LMR-${kind}-${randomUUID()}`;
      await db.pool.query(
        `INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest,provider_order_id,merchant_id,created_by,method,reference,received_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          id,
          booking,
          source,
          kind,
          amount,
          source === 'MANUAL'
            ? 'MANUAL_RENTAL_PAYMENT'
            : kind === 'FINAL'
              ? 'FINAL_RENTAL_PAYMENT'
              : 'INITIAL_RENTAL_PAYMENT',
          key,
          digest(),
          source === 'MIDTRANS' ? order : null,
          source === 'MIDTRANS' ? 'SYNTHETIC-MERCHANT' : null,
          source === 'MANUAL' ? actor : null,
          source === 'MANUAL' ? 'BANK_TRANSFER' : null,
          source === 'MANUAL' ? 'synthetic-reference' : null,
          source === 'MANUAL' ? '2020-11-01T00:00:00.123456Z' : null,
        ],
      );
      return id;
    }
    async function paid(id: string, status = 'PAID') {
      await transaction((client) =>
        client.query(
          `UPDATE lumora.payments SET status=$2,provider_transaction_id=CASE WHEN source='MIDTRANS' THEN $3 ELSE NULL END,
        received_at=coalesce(received_at,clock_timestamp()),verified_at=clock_timestamp(),verification_reference='synthetic-verified-proof' WHERE id=$1`,
          [id, status, randomUUID()],
        ),
      );
    }
    async function refund(
      payment: string,
      amount: string,
      source = 'MIDTRANS',
      key = digest(),
    ) {
      const id = randomUUID();
      await db.pool.query(
        `INSERT INTO lumora.payment_refunds(id,payment_id,amount,source,key_digest,request_digest,requested_by,approved_by,reason,method,reference)
        VALUES($1,$2,$3,$4,$5,$6,$7,$7,'Synthetic refund approval',$8,$9)`,
        [
          id,
          payment,
          amount,
          source,
          key,
          digest(),
          actor,
          source === 'MANUAL' ? 'BANK_TRANSFER' : null,
          source === 'MANUAL' ? 'synthetic-refund-reference' : null,
        ],
      );
      return id;
    }
    async function verifyRefund(client: PoolClient, id: string) {
      await client.query(
        'SELECT id FROM lumora.payments WHERE id=(SELECT payment_id FROM lumora.payment_refunds WHERE id=$1) FOR UPDATE',
        [id],
      );
      await client.query(
        `UPDATE lumora.payment_refunds SET status='VERIFIED',refunded_at=clock_timestamp(),verified_at=clock_timestamp(),verification_reference='synthetic-verified-refund',
        provider_refund_id=CASE WHEN source='MIDTRANS' THEN $2 ELSE NULL END WHERE id=$1`,
        [id, randomUUID()],
      );
    }
    return {
      isolated,
      db,
      actor,
      booking,
      attempt,
      paid,
      refund,
      transaction,
      verifyRefund,
      async terminalFixture(status: 'CANCELLED' | 'EXPIRED') {
        // Privileged fixture simulates an authoritative release, not a payment
        // verifier. Even setup uses Product -> Reservation -> allocation order.
        await createAllocationService(db.pool).withProduct(
          product,
          async (tx) => {
            await tx.client.query(
              'SELECT id FROM lumora.reservations WHERE id=$1 FOR UPDATE',
              [booking],
            );
            await tx.client.query(
              'UPDATE lumora.reservations SET status=$2 WHERE id=$1',
              [booking, status],
            );
            await tx.client.query(
              "UPDATE lumora.reservation_units SET allocation_state='RELEASED' WHERE reservation_id=$1",
              [booking],
            );
          },
        );
      },
      summary: () => readPaymentSummary(db.pool, booking),
      async close() {
        await db.close();
        await isolated.drop();
      },
    };
  } catch (error) {
    await db.close();
    await isolated.drop();
    throw error;
  }
}

test('payment migration failure rolls back all preceding DDL; empty down/up/replay preserves existing unit identities and refuses unknown future tables', async () => {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url),
    directory = await mkdtemp(join(tmpdir(), 'lumora-payment-before-'));
  try {
    for (const file of await readdir(migrationsDirectory))
      if (file.endsWith('.sql') && file < migration)
        await cp(join(migrationsDirectory, file), join(directory, file));
    await migrate(isolated.url, 'up', directory);
    const before = (
      await db.pool.query(
        'SELECT id,code FROM lumora.inventory_units ORDER BY id',
      )
    ).rows;
    await cp(join(migrationsDirectory, migration), join(directory, migration));
    await db.pool.query('CREATE TABLE lumora.payment_events(id integer)');
    await assert.rejects(migrate(isolated.url, 'up', directory));
    assert.equal(
      (await db.pool.query("SELECT to_regclass('lumora.payments') name"))
        .rows[0].name,
      null,
    );
    await db.pool.query('DROP TABLE lumora.payment_events');
    await migrate(isolated.url, 'up', directory);
    assert.deepEqual(await migrate(isolated.url, 'up', directory), []);
    await migrate(isolated.url, 'down', directory);
    await migrate(isolated.url, 'up', directory);
    assert.deepEqual(
      (
        await db.pool.query(
          'SELECT id,code FROM lumora.inventory_units ORDER BY id',
        )
      ).rows,
      before,
    );
    await db.pool.query('CREATE TABLE lumora.future_payment_probe(id integer)');
    await assert.rejects(migrate(isolated.url, 'down', directory));
  } finally {
    await db.close();
    await isolated.drop();
    await rm(directory, { recursive: true, force: true });
  }
});

test('DP/FULL/FINAL have distinct unique provider IDs, command keys and immutable exact money/identity; malformed attempts fail', async () => {
  const f = await fixture();
  try {
    const ids = await Promise.all(
      ['DP', 'FULL', 'FINAL'].map((kind) => f.attempt('1001', kind)),
    );
    const rows = (
      await f.db.pool.query('SELECT id,provider_order_id FROM lumora.payments')
    ).rows;
    assert.equal(new Set(rows.map((row) => row.provider_order_id)).size, 3);
    const first = ids[0]!;
    await assert.rejects(
      f.db.pool.query(
        `INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest,provider_order_id,merchant_id)
      SELECT $1,reservation_id,source,kind,amount,command_scope,$2,$3,provider_order_id,merchant_id FROM lumora.payments WHERE id=$4`,
        [randomUUID(), digest(), digest(), first],
      ),
      check('23505'),
    );
    await f.db.pool.query(
      "UPDATE lumora.payments SET method='bank_transfer' WHERE id=$1",
      [first],
    );
    await assert.rejects(
      f.db.pool.query(
        "UPDATE lumora.payments SET method='credit_card' WHERE id=$1",
        [first],
      ),
      check('23514'),
    );
    await assert.rejects(
      f.db.pool.query('UPDATE lumora.payments SET amount=1002 WHERE id=$1', [
        first,
      ]),
      check('23514'),
    );
    await assert.rejects(
      f.db.pool.query('DELETE FROM lumora.payments WHERE id=$1', [first]),
      check('23514'),
    );
    for (const amount of ['0', '-1', '1.5', '9223372036854775808'])
      await assert.rejects(f.attempt(amount));
    for (const sql of [
      "UPDATE lumora.payments SET status='PAID' WHERE id=$1",
      "UPDATE lumora.payments SET currency='USD' WHERE id=$1",
      "UPDATE lumora.payments SET request_digest=repeat('f',64) WHERE id=$1",
      "UPDATE lumora.payments SET expires_at='infinity' WHERE id=$1",
    ])
      await assert.rejects(f.db.pool.query(sql, [first]), check('23514'));
    const key = digest();
    await f.attempt('500', 'DP', 'MIDTRANS', key);
    await assert.rejects(
      f.attempt('500', 'DP', 'MIDTRANS', key),
      check('23505'),
    );
    await f.paid(first);
    const transaction = (
      await f.db.pool.query(
        'SELECT provider_transaction_id FROM lumora.payments WHERE id=$1',
        [first],
      )
    ).rows[0].provider_transaction_id;
    await assert.rejects(
      f.db.pool.query(
        'UPDATE lumora.payments SET provider_transaction_id=$2 WHERE id=$1',
        [ids[1], transaction],
      ),
      check('23505'),
    );
    await assert.rejects(migrate(f.isolated.url, 'down'));
  } finally {
    await f.close();
  }
});

test('events are bounded normalized append-only evidence with stable per-attempt dedup, not raw provider payload', async () => {
  const f = await fixture();
  try {
    const payment = await f.attempt(),
      event = randomUUID(),
      key = digest();
    const sql =
      "INSERT INTO lumora.payment_events(id,payment_id,event_digest,source,outcome,reason_code,provider_status,status_code,fraud_status) VALUES($1,$2,$3,'WEBHOOK','VERIFIED','VERIFIED_PAYMENT','settlement','200','accept')";
    await f.db.pool.query(sql, [event, payment, key]);
    await assert.rejects(
      f.db.pool.query(sql, [randomUUID(), payment, key]),
      check('23505'),
    );
    await assert.rejects(
      f.db.pool.query(
        "UPDATE lumora.payment_events SET outcome='RECEIVED' WHERE id=$1",
        [event],
      ),
    );
    await assert.rejects(
      f.db.pool.query('DELETE FROM lumora.payment_events WHERE id=$1', [event]),
    );
    await assert.rejects(
      f.db.pool.query(
        "INSERT INTO lumora.payment_events(id,payment_id,event_digest,source,outcome,reason_code) VALUES($1,$2,$3,'WEBHOOK','REJECTED','private customer payload')",
        [randomUUID(), payment, digest()],
      ),
      check('23514'),
    );
    assert.equal(
      (await f.summary()).net_paid,
      '0',
      'a verified event alone never credits an unverified attempt',
    );
  } finally {
    await f.close();
  }
});

test('net rental state derives from verified receipts and refunds independently of reservation status, with no deposit credit', async () => {
  const f = await fixture();
  try {
    const initial = await f.attempt('501'),
      final = await f.attempt('500', 'FINAL');
    assert.equal((await f.summary()).aggregate_payment_state, 'UNPAID');
    await f.paid(initial);
    assert.equal((await f.summary()).net_paid, '501');
    assert.equal((await f.summary()).outstanding, '500');
    assert.equal((await f.summary()).aggregate_payment_state, 'PARTIALLY_PAID');
    await f.paid(final);
    assert.equal((await f.summary()).aggregate_payment_state, 'PAID');
    const extra = await f.attempt('300', 'FULL');
    await f.paid(extra);
    assert.equal((await f.summary()).aggregate_payment_state, 'OVERPAID');
    assert.equal((await f.summary()).overpaid, '300');
    await f.terminalFixture('CANCELLED');
    assert.equal((await f.summary()).net_paid, '1301');
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.payment_refunds'))
        .rows[0].count,
      '0',
    );
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT deposit_expected FROM lumora.reservations WHERE id=$1',
          [f.booking],
        )
      ).rows[0].deposit_expected,
      '401',
    );
  } finally {
    await f.close();
  }
});

test('partial/full verified refunds preserve original receipt; pending/failed requests do not change balances or permit excess refunds', async () => {
  const f = await fixture();
  try {
    const payment = await f.attempt();
    await f.paid(payment);
    const pending = await f.refund(payment, '400'),
      failed = await f.refund(payment, '900');
    await f.db.pool.query(
      "UPDATE lumora.payment_refunds SET status='FAILED' WHERE id=$1",
      [failed],
    );
    assert.equal((await f.summary()).net_paid, '1001');
    await f.transaction((client) => f.verifyRefund(client, pending));
    assert.equal((await f.summary()).net_paid, '601');
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT refund_state FROM lumora.payment_totals WHERE id=$1',
          [payment],
        )
      ).rows[0].refund_state,
      'PARTIALLY_REFUNDED',
    );
    const excess = await f.refund(payment, '602');
    await assert.rejects(
      f.transaction((client) => f.verifyRefund(client, excess)),
      check('23514'),
    );
    const rest = await f.refund(payment, '601');
    await f.transaction((client) => f.verifyRefund(client, rest));
    assert.equal((await f.summary()).net_paid, '0');
    assert.equal((await f.summary()).outstanding, '1001');
    const receipt = (
      await f.db.pool.query(
        'SELECT amount,status,refund_state FROM lumora.payment_totals WHERE id=$1',
        [payment],
      )
    ).rows[0];
    assert.deepEqual(receipt, {
      amount: '1001',
      status: 'PAID',
      refund_state: 'REFUNDED',
    });
    await assert.rejects(
      f.db.pool.query(
        "UPDATE lumora.payment_refunds SET status='CANCELLED' WHERE id=$1",
        [pending],
      ),
      check('23514'),
    );
    await assert.rejects(
      f.db.pool.query('DELETE FROM lumora.payment_refunds WHERE id=$1', [rest]),
      check('23514'),
    );
    await assert.rejects(f.refund(payment, '1002'), check('23514'));
  } finally {
    await f.close();
  }
});

test('late verified review funds stay visible separately, can be refunded, and never resurrect reservation or allocation', async () => {
  const f = await fixture();
  try {
    const payment = await f.attempt();
    await f.db.pool.query(
      "UPDATE lumora.payments SET status='EXPIRED' WHERE id=$1",
      [payment],
    );
    await f.terminalFixture('EXPIRED');
    await assert.rejects(f.paid(payment), check('23514'));
    await f.paid(payment, 'PAID_NEEDS_REVIEW');
    let summary = await f.summary();
    assert.equal(summary.gross_verified_received, '1001');
    assert.equal(summary.net_paid, '0');
    assert.equal(summary.unresolved_received_funds, '1001');
    assert.equal(summary.outstanding, '1001');
    const refund = await f.refund(payment, '200');
    await f.transaction((client) => f.verifyRefund(client, refund));
    summary = await f.summary();
    assert.equal(summary.unresolved_received_funds, '801');
    assert.equal(summary.net_paid, '0');
    await f.db.pool.query(
      "UPDATE lumora.payments SET status='PAID' WHERE id=$1",
      [payment],
    );
    summary = await f.summary();
    assert.equal(summary.net_paid, '801');
    assert.equal(summary.unresolved_received_funds, '0');
    assert.equal(summary.gross_verified_received, '1001');
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT status FROM lumora.reservations WHERE id=$1',
          [f.booking],
        )
      ).rows[0].status,
      'EXPIRED',
    );
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT allocation_state FROM lumora.reservation_units WHERE reservation_id=$1',
          [f.booking],
        )
      ).rows[0].allocation_state,
      'RELEASED',
    );
    await assert.rejects(
      f.db.pool.query(
        "UPDATE lumora.payments SET status='PENDING',verified_at=NULL WHERE id=$1",
        [payment],
      ),
      check('23514'),
    );
  } finally {
    await f.close();
  }
});

test('refund references, approvals and verification proof are required, bounded and deduplicated', async () => {
  const f = await fixture();
  try {
    const payment = await f.attempt();
    await f.paid(payment);
    const key = digest(),
      refund = await f.refund(payment, '100', 'MIDTRANS', key);
    await assert.rejects(
      f.refund(payment, '100', 'MIDTRANS', key),
      check('23505'),
    );
    await assert.rejects(
      f.db.pool.query(
        "UPDATE lumora.payment_refunds SET status='VERIFIED' WHERE id=$1",
        [refund],
      ),
      check('23514'),
    );
    await assert.rejects(
      f.db.pool.query(
        "INSERT INTO lumora.payment_refunds(id,payment_id,amount,source,key_digest,request_digest,requested_by,approved_by,reason) VALUES($1,$2,1,'MIDTRANS',$3,$4,$5,NULL,'Synthetic')",
        [randomUUID(), payment, digest(), digest(), f.actor],
      ),
      check('23502'),
    );
    await f.transaction((client) => f.verifyRefund(client, refund));
    const reference = (
      await f.db.pool.query(
        'SELECT provider_refund_id FROM lumora.payment_refunds WHERE id=$1',
        [refund],
      )
    ).rows[0].provider_refund_id;
    const other = await f.refund(payment, '100');
    await assert.rejects(
      f.transaction(async (client) => {
        await client.query(
          "UPDATE lumora.payment_refunds SET status='VERIFIED',verified_at=clock_timestamp(),refunded_at=clock_timestamp(),verification_reference='synthetic-proof',provider_refund_id=$2 WHERE id=$1",
          [other, reference],
        );
      }),
      check('23505'),
    );
    assert.equal((await f.summary()).verified_refunds, '100');
  } finally {
    await f.close();
  }
});

test('concurrent refunds serialize on the booking/payment and cannot verify more than the original received amount', async () => {
  const f = await fixture();
  const running: Promise<unknown>[] = [];
  let release: (() => void) | undefined;
  try {
    const payment = await f.attempt();
    await f.paid(payment);
    const a = await f.refund(payment, '600'),
      b = await f.refund(payment, '600');
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let acquired!: () => void;
    const ready = new Promise<void>((resolve) => {
      acquired = resolve;
    });
    const first = f.transaction(async (client) => {
      await f.verifyRefund(client, a);
      acquired();
      await gate;
    });
    running.push(first);
    await Promise.race([
      ready,
      first.then(() => {
        throw new Error('Refund barrier was not reached');
      }),
    ]);
    const second = f
      .transaction((client) => f.verifyRefund(client, b))
      .then(
        () => 'success',
        (error: { code: string }) => error.code,
      );
    running.push(second);
    const deadline = Date.now() + 1200;
    let waiting = false;
    do {
      waiting = (
        await f.db.pool.query(
          "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%lumora.reservations%FOR UPDATE%') waiting",
        )
      ).rows[0].waiting as boolean;
      if (waiting) break;
      await delay(10);
    } while (Date.now() < deadline);
    assert.equal(waiting, true);
    release!();
    await first;
    assert.equal(await second, '23514');
    assert.equal((await f.summary()).verified_refunds, '600');
    assert.equal((await f.summary()).net_paid, '401');
  } finally {
    release?.();
    await Promise.allSettled(running);
    await f.close();
  }
});

test('manual receipts need actor/method/reference/time and exact large aggregates do not overflow or rewrite historical evidence', async () => {
  const f = await fixture('9007199254740993');
  try {
    const manual = await f.attempt('9007199254740993', 'FULL', 'MANUAL');
    await assert.rejects(
      f.db.pool.query(
        "INSERT INTO lumora.payments(id,reservation_id,source,kind,amount,command_scope,key_digest,request_digest) VALUES($1,$2,'MANUAL','DP',1,'MANUAL_RENTAL_PAYMENT',$3,$4)",
        [randomUUID(), f.booking, digest(), digest()],
      ),
      check('23514'),
    );
    await f.paid(manual);
    assert.equal((await f.summary()).net_paid, '9007199254740993');
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT received_at FROM lumora.payments WHERE id=$1',
          [manual],
        )
      ).rows[0].received_at,
      '2020-11-01 00:00:00.123456+00',
    );
    await assert.rejects(
      f.db.pool.query(
        'UPDATE lumora.payments SET received_at=clock_timestamp() WHERE id=$1',
        [manual],
      ),
      check('23514'),
    );
    const gatewayRefund = await f.refund(manual, '1', 'MIDTRANS').then(
      () => true,
      () => false,
    );
    assert.equal(gatewayRefund, false);
    const refund = await f.refund(manual, '1', 'MANUAL');
    await f.transaction((client) => f.verifyRefund(client, refund));
    assert.equal((await f.summary()).net_paid, '9007199254740992');
    for (let i = 0; i < 2; i++) {
      const id = await f.attempt('9223372036854775807', 'FULL');
      await f.paid(id);
    }
    assert.equal(
      (await f.summary()).net_paid,
      (9007199254740992n + 2n * 9223372036854775807n).toString(),
    );
    await assert.rejects(
      readPaymentSummary(f.db.pool, randomUUID()),
      (error) =>
        !!error &&
        typeof error === 'object' &&
        'status' in error &&
        error.status === 404,
    );
  } finally {
    await f.close();
  }
});
