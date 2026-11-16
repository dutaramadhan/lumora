import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createAdminReservationFixture } from './support/admin-reservation-fixture.js';
import { createTestDatabase } from './database-harness.js';
import { createDatabase } from '../src/database/pool.js';
import { migrate } from '../scripts/migration-runner.js';
import { createExpenseRouter } from '../src/modules/finance/expense.controller.js';

test('expense entries validate category, cash, date, private proof and permissions', async () => {
  const f = await createAdminReservationFixture();
  try {
    const evidence = await f.image(),
      publicPhoto = await f.image('PRODUCT');
    const input = {
      category: 'MAINTENANCE',
      amount: '9007199254740993',
      spent_at: '2026-01-01T17:00:00Z',
      description: '  Synthetic expense  ',
      evidence_id: evidence.id,
    };
    for (const fields of [
      { amount: '0' },
      { amount: 10 },
      { amount: '1.5' },
      { amount: '9223372036854775808' },
      { category: 'OTHER_FEE' },
      { spent_at: '2026-02-30T00:00:00Z' },
      { spent_at: '9999-01-01T00:00:00Z' },
      { created_by: f.owner.user_id },
      { evidence_id: publicPhoto.id },
    ]) {
      assert.equal(
        (await f.postAdmin('/expenses', { ...input, ...fields })).status,
        400,
      );
    }
    assert.equal((await f.postAdmin('/expenses', input, 'NONE')).status, 401);
    assert.equal((await f.getAdmin('/expenses', 'NONE')).status, 401);
    assert.equal(
      (
        await f.postAdmin('/expenses', input, 'ADMIN', randomUUID(), {
          'X-CSRF-Token': 'wrong',
        })
      ).status,
      403,
    );
    const key = randomUUID();
    const writes = await Promise.all([
      f.postAdmin('/expenses', input, 'ADMIN', key),
      f.postAdmin('/expenses', input, 'ADMIN', key),
    ]);
    for (const write of writes)
      assert.equal(write.status, 201, JSON.stringify(write.body));
    const entry = writes[0]!.body.data;
    assert.deepEqual(writes[1]!.body.data, entry);
    assert.equal(entry.created_by, f.admin.user_id);
    assert.equal(entry.amount, input.amount);
    assert.equal(entry.description, 'Synthetic expense');
    assert.doesNotMatch(JSON.stringify(entry), /digest|key_digest/);
    assert.equal(
      (await f.postAdmin('/expenses', { ...input, amount: '1' }, 'ADMIN', key))
        .status,
      409,
    );
    for (const category of [
      'REPAIR',
      'CLEANING',
      'TRANSPORT',
      'DECORATION',
      'MARKETING',
      'OTHER',
    ]) {
      const r = await f.postAdmin(
        '/expenses',
        { category, spent_at: input.spent_at, amount: '1' },
        'OWNER',
      );
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.data.evidence_id, null);
    }
    const day = await f.getAdmin(
      '/expenses?category=MAINTENANCE&start=2026-01-02&end=2026-01-03',
    );
    assert.equal(day.status, 200);
    assert.match(day.headers.get('cache-control') ?? '', /no-store/);
    assert.deepEqual(day.body.data.items, [entry]);
    assert.deepEqual(
      (await f.getAdmin('/expenses?start=2026-01-01&end=2026-01-02')).body.data
        .items,
      [],
    );
    assert.equal((await f.getAdmin('/expenses?start=2026-01-01')).status, 400);
    for (let n = 0; n < 25; n++) {
      assert.equal(
        (
          await f.postAdmin('/expenses', {
            category: 'OTHER',
            amount: '1',
            spent_at: input.spent_at,
          })
        ).status,
        201,
      );
    }
    const first = (await f.getAdmin('/expenses?category=OTHER')).body.data;
    const second = (
      await f.getAdmin('/expenses?category=OTHER&after=' + first.next_cursor)
    ).body.data;
    assert.equal(first.items.length, 25);
    assert.equal(second.items.length, 1);
    assert.equal(
      new Set([...first.items, ...second.items].map((r) => r.id)).size,
      26,
    );
    assert.equal(
      (await f.getAdmin('/expenses?after=' + first.next_cursor)).body.error
        .code,
      'INVALID_CURSOR',
    );
    const audit = await f.db.pool.query(
      "SELECT count(*)::int n FROM lumora.activity_logs WHERE object_id=$1 AND action='EXPENSE_RECORDED'",
      [entry.id],
    );
    assert.equal(audit.rows[0].n, 1);
    await f.db.pool
      .query(`ALTER TABLE lumora.activity_logs ADD CONSTRAINT reject_expense_audit
      CHECK (action <> 'EXPENSE_RECORDED') NOT VALID`);
    const retryKey = randomUUID();
    const retryBody = { ...input, description: 'Synthetic rollback probe' };
    assert.equal(
      (await f.postAdmin('/expenses', retryBody, 'ADMIN', retryKey)).status,
      500,
    );
    const failed = await f.db.pool.query(
      "SELECT id FROM lumora.expenses WHERE description='Synthetic rollback probe'",
    );
    assert.equal(failed.rowCount, 0);
    await f.db.pool.query(
      'ALTER TABLE lumora.activity_logs DROP CONSTRAINT reject_expense_audit',
    );
    assert.equal(
      (await f.postAdmin('/expenses', retryBody, 'ADMIN', retryKey)).status,
      201,
    );
    await assert.rejects(
      f.db.pool.query('UPDATE lumora.expenses SET amount=1 WHERE id=$1', [
        entry.id,
      ]),
      /immutable/,
    );
    await assert.rejects(migrate(f.isolated.url, 'down'), /forward repair/);
  } finally {
    await f.close();
  }
});

test('expense startup requires migration and untouched schema can roll back', async () => {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url);
  try {
    await migrate(isolated.url);
    await createExpenseRouter(db.pool);
    // Remove package checkout and catalog before rolling back expenses.
    await migrate(isolated.url, 'down');
    await migrate(isolated.url, 'down');
    await migrate(isolated.url, 'down');
    await migrate(isolated.url, 'down');
    await assert.rejects(createExpenseRouter(db.pool), /migration is required/);
    await migrate(isolated.url);
    await createExpenseRouter(db.pool);
  } finally {
    await db.close();
    await isolated.drop();
  }
});
