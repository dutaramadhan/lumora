import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createAdminReservationFixture } from './support/admin-reservation-fixture.js';
import { createTestDatabase } from './database-harness.js';
import { createDatabase } from '../src/database/pool.js';
import { migrate, migrationsDirectory } from '../scripts/migration-runner.js';
import { createDepositService } from '../src/modules/finance/deposit.service.js';
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function fixture() {
  const f = await createAdminReservationFixture();
  try {
    const evidence = await f.image();
    const path = `/reservations/${f.bookingId}/deposits`;
    const now = () => new Date(Date.now() - 500).toISOString();
    return {
      ...f,
      path,
      evidence,
      now,
      receipt: (version = 0, amount = '100', proof = evidence.id) => ({
        ledger_version: version,
        amount,
        method: 'BANK_TRANSFER',
        reference: 'synthetic-' + randomUUID(),
        evidence_id: proof,
        occurred_at: now(),
        reason: 'Synthetic actual receipt',
        confirmed_received: true,
      }),
      assessment: (version = 1, amount = '60') => ({
        ledger_version: version,
        damage_amount: amount,
        assessment_reference: 'Synthetic agreed final assessment',
        policy_reference: 'Synthetic signed terms, not production policy',
        assessment_evidence_id: evidence.id,
        reason: 'Synthetic inspection-based assessment',
        confirmed_assessment: true,
      }),
      proof: (amount: string, proof = evidence.id, cash = false) => ({
        amount,
        ...(cash ? { method: 'BANK_TRANSFER' } : {}),
        reference: 'synthetic-' + randomUUID(),
        evidence_id: proof,
        occurred_at: now(),
      }),
      async read(query = '') {
        const r = await f.getAdmin(path + query);
        assert.equal(r.status, 200);
        return r.body.data;
      },
      // Trusted fixture for the future #52/#54 writers, never a production endpoint.
      async inspect(count = 2) {
        const rows = (
          await f.db.pool.query(
            'SELECT id FROM lumora.reservation_units WHERE reservation_id=$1 ORDER BY unit_id',
            [f.bookingId],
          )
        ).rows;
        await f.db.pool.query(
          "UPDATE lumora.reservations SET status='ON_RENT' WHERE id=$1",
          [f.bookingId],
        );
        for (const [n, u] of rows.entries()) {
          await f.db.pool.query(
            "UPDATE lumora.reservation_units SET allocation_state='HANDED_OVER',handed_over_at=clock_timestamp()-interval '2 hours' WHERE id=$1 AND handed_over_at IS NULL",
            [u.id],
          );
          if (n >= count) continue;
          await f.db.pool.query(
            "UPDATE lumora.reservation_units SET allocation_state='RETURNED_PENDING_INSPECTION',returned_at=clock_timestamp()-interval '1 hour' WHERE id=$1 AND returned_at IS NULL",
            [u.id],
          );
          await f.db.pool.query(
            "INSERT INTO lumora.return_items(id,reservation_unit_id,returned_at,inspected_at,inspector_id,condition,notes,evidence_id) SELECT $1,id,returned_at,clock_timestamp()-interval '30 minutes',$2,'DAMAGED','Synthetic final inspection',$3 FROM lumora.reservation_units WHERE id=$4 ON CONFLICT(reservation_unit_id) DO NOTHING",
            [randomUUID(), f.admin.user_id, evidence.id, u.id],
          );
        }
        return rows;
      },
    };
  } catch (e) {
    await f.close();
    throw e;
  }
}
async function collect(f: Fixture, amount = '100') {
  const body = f.receipt(0, amount);
  const r = await f.postAdmin(f.path + '/collect', body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { body, result: r.body.data };
}
async function rental(f: Fixture) {
  return (
    await f.db.pool.query(
      'SELECT net_paid::text,outstanding::text,verified_refunds::text FROM lumora.reservation_payment_totals WHERE reservation_id=$1',
      [f.bookingId],
    )
  ).rows[0];
}

test('expected deposit never implies cash; manual collection is exact, audited, immutable and replayed without duplicate liability', async () => {
  const f = await fixture();
  try {
    const before = await f.read();
    assert.equal(before.ledger.expected_amount, '802');
    assert.equal(before.ledger.collected, '0');
    assert.equal(before.ledger.status, 'NOT_COLLECTED');
    assert.equal(before.ledger.id, null);
    assert.equal(before.ledger.version, 0);
    const money = await rental(f),
      body = f.receipt(0, '9007199254740993'),
      key = randomUUID();
    const a = await f.postAdmin(f.path + '/collect', body, 'ADMIN', key);
    assert.equal(a.status, 200);
    assert.equal(a.body.data.ledger.collected, '9007199254740993');
    assert.deepEqual(
      (await f.postAdmin(f.path + '/collect', body, 'ADMIN', key)).body.data,
      a.body.data,
    );
    assert.equal((await f.read()).history.items[0].actor_id, f.admin.user_id);
    assert.deepEqual(await rental(f), money);
    assert.equal(
      (
        await f.postAdmin(
          f.path + '/collect',
          { ...body, amount: '5' },
          'ADMIN',
          key,
        )
      ).body.error.code,
      'IDEMPOTENCY_KEY_REUSED',
    );
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*) FROM lumora.activity_logs WHERE action='DEPOSIT_COLLECTED'",
        )
      ).rows[0].count,
      '1',
    );
    await assert.rejects(
      f.db.pool.query('UPDATE lumora.deposit_movements SET amount=1'),
    );
    await assert.rejects(
      f.db.pool.query('DELETE FROM lumora.deposit_command_keys'),
    );
  } finally {
    await f.close();
  }
});

test('settlement requires every returned unit inspection; damaged inspection does not clear stock or manufacture rental money', async () => {
  const f = await fixture();
  try {
    await collect(f);
    let r = await f.postAdmin(f.path + '/settle', f.assessment());
    assert.equal(r.body.error.code, 'INSPECTION_REQUIRED');
    await f.inspect(1);
    assert.equal((await f.read()).ledger.inspection_complete, false);
    r = await f.postAdmin(f.path + '/settle', f.assessment());
    assert.equal(r.body.error.code, 'INSPECTION_REQUIRED');
    await f.inspect();
    const money = await rental(f);
    r = await f.postAdmin(f.path + '/settle', {
      ...f.assessment(),
      used: f.proof('60'),
      refunded: f.proof('40', f.evidence.id, true),
      confirmed_refunded: true,
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.ledger.used, '60');
    assert.equal(r.body.data.ledger.refunded, '40');
    assert.equal(r.body.data.ledger.held, '0');
    assert.equal(r.body.data.ledger.status, 'PARTIALLY_USED');
    assert.deepEqual(await rental(f), money);
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*) FROM lumora.reservation_units WHERE reservation_id=$1 AND allocation_state='RETURNED_PENDING_INSPECTION' AND inspection_cleared_at IS NULL",
          [f.bookingId],
        )
      ).rows[0].count,
      '2',
    );
    await assert.rejects(
      f.db.pool.query("UPDATE lumora.return_items SET condition='GOOD'"),
    );
  } finally {
    await f.close();
  }
});

test('partial use and refunds serialize concurrent retries and cannot overdraw collected deposit', async () => {
  const f = await fixture();
  try {
    await collect(f);
    await f.inspect();
    const a = { ...f.assessment(1, '100'), used: f.proof('70') },
      b = {
        ...f.assessment(1, '100'),
        refunded: f.proof('70', f.evidence.id, true),
        confirmed_refunded: true,
      };
    const results = await Promise.all([
      f.postAdmin(f.path + '/settle', a),
      f.postAdmin(f.path + '/settle', b),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const d = (await f.read()).ledger;
    assert.equal(BigInt(d.used) + BigInt(d.refunded), 70n);
    assert.equal(d.held, '30');
    const r = await f.postAdmin(f.path + '/settle', {
      ...f.assessment(d.version, '100'),
      used: f.proof('31'),
    });
    assert.equal(r.body.error.code, 'DEPOSIT_BUDGET_EXCEEDED');
    assert.equal((await f.read()).ledger.held, '30');
  } finally {
    await f.close();
  }
});

test('database cross-connection guard caps direct positive movements without relying on optimistic HTTP versions', async () => {
  const f = await fixture();
  try {
    await collect(f);
    await f.inspect();
    const a = await f.postAdmin(f.path + '/settle', f.assessment(1, '100'));
    assert.equal(a.status, 200);
    const dep = a.body.data.ledger.id,
      c1 = await f.db.pool.connect(),
      c2 = await f.db.pool.connect();
    try {
      await c1.query('BEGIN');
      await c2.query('BEGIN');
      const insert = (c: typeof c1) =>
        c.query(
          "INSERT INTO lumora.deposit_movements(id,deposit_id,movement_type,amount,reference,evidence_id,actor_id,reason,occurred_at) VALUES($1,$2,'USED',70,$3,$4,$5,'Synthetic direct writer',clock_timestamp())",
          [randomUUID(), dep, randomUUID(), f.evidence.id, f.admin.user_id],
        );
      await insert(c1);
      const waiting = insert(c2);
      await delay(30);
      await c1.query('COMMIT');
      await assert.rejects(waiting, /budget exceeded/);
      await c2.query('ROLLBACK');
    } finally {
      await c1.query('ROLLBACK');
      await c2.query('ROLLBACK');
      c1.release();
      c2.release();
    }
    assert.equal((await f.read()).ledger.used, '70');
  } finally {
    await f.close();
  }
});

test('excess damage is separate receivable and actual damage receipt; using deposit is not new cash or rental revenue', async () => {
  const f = await fixture();
  try {
    await collect(f);
    await f.inspect();
    const baseline = await rental(f);
    const settled = await f.postAdmin(f.path + '/settle', {
      ...f.assessment(1, '150'),
      used: f.proof('100'),
    });
    assert.equal(settled.status, 200);
    assert.equal(settled.body.data.ledger.excess_damage, '50');
    assert.equal(settled.body.data.ledger.damage_outstanding, '50');
    const proof = await f.image(),
      body = f.receipt(2, '50', proof.id),
      key = randomUUID();
    const r = await f.postAdmin(
      f.path + '/damage-receipts',
      body,
      'ADMIN',
      key,
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.ledger.damage_received, '50');
    assert.equal(r.body.data.ledger.damage_outstanding, '0');
    assert.equal(r.body.data.ledger.collected, '100');
    assert.equal(r.body.data.ledger.used, '100');
    assert.equal(r.body.data.ledger.status, 'FULLY_USED');
    assert.deepEqual(await rental(f), baseline);
    assert.deepEqual(
      (await f.postAdmin(f.path + '/damage-receipts', body, 'ADMIN', key)).body
        .data,
      r.body.data,
    );
    assert.equal(
      (await f.read('?kind=damage-receipts')).history.items.length,
      1,
    );
    assert.equal(
      (
        await f.postAdmin(
          f.path + '/damage-receipts',
          f.receipt(3, '1', proof.id),
        )
      ).body.error.code,
      'DAMAGE_BUDGET_EXCEEDED',
    );
  } finally {
    await f.close();
  }
});

test('pre-handoff receipts close after any handover; prior receipt replay survives lifecycle and assessment changes', async () => {
  const f = await fixture();
  try {
    const body = f.receipt(),
      key = randomUUID();
    const a = await f.postAdmin(f.path + '/collect', body, 'ADMIN', key);
    await f.inspect(1);
    assert.equal(
      (await f.postAdmin(f.path + '/collect', f.receipt(1))).body.error.code,
      'DEPOSIT_COLLECTION_CLOSED',
    );
    assert.deepEqual(
      (await f.postAdmin(f.path + '/collect', body, 'ADMIN', key)).body.data,
      a.body.data,
    );
    const changed = (await f.read()).ledger;
    assert.equal(changed.version, 1);
    assert.equal(changed.inspection_complete, false);
  } finally {
    await f.close();
  }
});

test('failed audit rolls back receipt, ledger identity and command key; retry can safely succeed', async () => {
  const f = await fixture();
  try {
    await f.db.pool.query(
      "CREATE FUNCTION lumora.fail_deposit_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='DEPOSIT_COLLECTED' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_deposit_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.fail_deposit_audit()",
    );
    const body = f.receipt(),
      key = randomUUID();
    assert.equal(
      (await f.postAdmin(f.path + '/collect', body, 'ADMIN', key)).status,
      500,
    );
    assert.equal((await f.read()).ledger.id, null);
    assert.equal(
      (
        await f.db.pool.query(
          'SELECT count(*) FROM lumora.deposit_command_keys',
        )
      ).rows[0].count,
      '0',
    );
    await f.db.pool.query(
      'DROP TRIGGER fail_deposit_audit ON lumora.activity_logs',
    );
    assert.equal(
      (await f.postAdmin(f.path + '/collect', body, 'ADMIN', key)).status,
      200,
    );
  } finally {
    await f.close();
  }
});

test('HTTP permissions, CSRF, private evidence, timestamps, duplicates and immutable assessment are enforced', async () => {
  const f = await fixture();
  try {
    assert.equal((await f.getAdmin(f.path, 'NONE')).status, 401);
    assert.equal(
      (
        await f.postAdmin(
          f.path + '/collect',
          f.receipt(),
          'ADMIN',
          randomUUID(),
          { 'X-CSRF-Token': 'b'.repeat(64) },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await f.postAdmin(f.path + '/collect', {
          ...f.receipt(),
          evidence_id: (await f.image('PRODUCT')).id,
        })
      ).body.error.code,
      'INVALID_EVIDENCE',
    );
    assert.equal(
      (
        await f.postAdmin(f.path + '/collect', {
          ...f.receipt(),
          occurred_at: '2099-01-01T00:00:00Z',
        })
      ).status,
      400,
    );
    assert.equal((await f.getAdmin(f.path + '?page=01')).status, 400);
    await collect(f);
    assert.equal(
      (await f.postAdmin(f.path + '/collect', f.receipt(1))).body.error.code,
      'DEPOSIT_MOVEMENT_ALREADY_RECORDED',
    );
    await f.inspect();
    let r = await f.postAdmin(f.path + '/settle', {
      ...f.assessment(),
      used: { ...f.proof('10'), occurred_at: '2020-01-01T00:00:00Z' },
    });
    assert.equal(r.status, 400);
    r = await f.postAdmin(f.path + '/settle', f.assessment());
    assert.equal(r.status, 200);
    assert.equal(
      (await f.postAdmin(f.path + '/settle', f.assessment(2, '61'))).body.error
        .code,
      'DAMAGE_ASSESSMENT_CONFLICT',
    );
    assert.equal(
      (await f.postAdmin(f.path + '/damage-receipts', f.receipt(2, '10'))).body
        .error.code,
      'DEPOSIT_MOVEMENT_ALREADY_RECORDED',
    );
    assert.doesNotMatch(
      JSON.stringify(await f.read()),
      /csrf|token_hash|whatsapp|password|provider/,
    );
  } finally {
    await f.close();
  }
});

test('auth revocation while waiting for shared Product lock also denies immutable receipt replay', async () => {
  const f = await fixture();
  try {
    const body = f.receipt(),
      key = randomUUID();
    assert.equal(
      (await f.postAdmin(f.path + '/collect', body, 'ADMIN', key)).status,
      200,
    );
    const c = await f.db.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SELECT id FROM lumora.products FOR UPDATE');
      const waiting = f.postAdmin(f.path + '/collect', body, 'ADMIN', key);
      await delay(30);
      await c.query(
        'UPDATE lumora.admin_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1',
        [f.admin.user_id],
      );
      await c.query('COMMIT');
      assert.equal((await waiting).status, 401);
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
    assert.equal(
      (await f.db.pool.query('SELECT count(*) FROM lumora.deposit_movements'))
        .rows[0].count,
      '1',
    );
  } finally {
    await f.close();
  }
});

test('combined settlement rolls back assessment and first movement when the second proof is invalid', async () => {
  const f = await fixture();
  try {
    await collect(f);
    await f.inspect();
    const bad = await f.image('PRODUCT'),
      body = {
        ...f.assessment(),
        used: f.proof('60'),
        refunded: f.proof('40', bad.id, true),
        confirmed_refunded: true,
      },
      key = randomUUID();
    assert.equal(
      (await f.postAdmin(f.path + '/settle', body, 'ADMIN', key)).status,
      400,
    );
    const before = (await f.read()).ledger;
    assert.equal(before.version, 1);
    assert.equal(before.held, '100');
    assert.equal(before.used, '0');
    assert.equal(before.damage_assessed, null);
    const r = await f.postAdmin(
      f.path + '/settle',
      { ...body, refunded: f.proof('40', f.evidence.id, true) },
      'ADMIN',
      key,
    );
    assert.equal(r.status, 200);
    assert.equal(r.body.data.ledger.held, '0');
  } finally {
    await f.close();
  }
});

test('zero-damage assessment refunds actual collected cash and absent collection stays zero', async () => {
  const f = await fixture();
  try {
    await collect(f);
    await f.inspect();
    const r = await f.postAdmin(f.path + '/settle', {
      ...f.assessment(1, '0'),
      refunded: f.proof('100', f.evidence.id, true),
      confirmed_refunded: true,
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.ledger.status, 'REFUNDED');
    assert.equal(r.body.data.ledger.damage_outstanding, '0');
    assert.equal(r.body.data.ledger.used, '0');
    const old = await f.read('?page_size=1');
    assert.equal(old.history.items.length, 1);
    assert.equal(old.history.has_more, true);
    const next = await f.read('?page_size=1&page=2');
    assert.notEqual(next.history.items[0].id, old.history.items[0].id);
  } finally {
    await f.close();
  }
});

test('damage cash and deposit use compete for one damage budget without double-counting', async () => {
  const f = await fixture();
  try {
    await collect(f);
    await f.inspect();
    assert.equal(
      (await f.postAdmin(f.path + '/settle', f.assessment(1, '100'))).status,
      200,
    );
    const extra = await f.image();
    const results = await Promise.all([
      f.postAdmin(f.path + '/settle', {
        ...f.assessment(2, '100'),
        used: f.proof('70'),
      }),
      f.postAdmin(f.path + '/damage-receipts', f.receipt(2, '70', extra.id)),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const d = (await f.read()).ledger;
    assert.equal(BigInt(d.used) + BigInt(d.damage_received), 70n);
    assert.equal(d.damage_outstanding, '30');
    assert.equal(d.collected, '100');
  } finally {
    await f.close();
  }
});

test('deposit migration is atomic, empty-reversible, repeatable and refuses populated/later-domain rollback', async () => {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url),
    dir = await mkdtemp(join(tmpdir(), 'lumora-deposit-')),
    name = '202611090002_deposit_ledger.sql';
  try {
    for (const file of await readdir(migrationsDirectory))
      if (file.endsWith('.sql') && file < name)
        await cp(join(migrationsDirectory, file), join(dir, file));
    await migrate(isolated.url, 'up', dir);
    await assert.rejects(
      createDepositService(db.pool),
      /migration is required/,
    );
    await db.pool.query('CREATE TABLE lumora.deposits(id integer)');
    await cp(join(migrationsDirectory, name), join(dir, name));
    await assert.rejects(migrate(isolated.url, 'up', dir));
    assert.equal(
      (await db.pool.query("SELECT to_regclass('lumora.return_items') name"))
        .rows[0].name,
      null,
    );
    await db.pool.query('DROP TABLE lumora.deposits');
    await migrate(isolated.url, 'up', dir);
    assert.deepEqual(await migrate(isolated.url, 'up', dir), []);
    await migrate(isolated.url, 'down', dir);
    await migrate(isolated.url, 'up', dir);
    await db.pool.query('CREATE TABLE lumora.later_finance_table(id integer)');
    await assert.rejects(migrate(isolated.url, 'down', dir), /forward repair/);
  } finally {
    await db.close();
    await isolated.drop();
    await rm(dir, { recursive: true, force: true });
  }
});
