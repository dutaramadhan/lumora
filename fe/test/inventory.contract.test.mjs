import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createAdminReservationFixture } from '../../be/test/support/admin-reservation-fixture.ts';
import { createInventoryAdminClient } from '../src/lib/api/inventory-admin.ts';
import { createTestDatabase } from '../../be/test/database-harness.ts';
import { createDatabase } from '../../be/src/database/pool.ts';
import {
  migrate,
  migrationsDirectory,
} from '../../be/scripts/migration-runner.ts';
function clientFor(f, role = 'ADMIN') {
  return createInventoryAdminClient(async (url, options = {}) => {
    const path = String(url).slice('/api/admin'.length),
      h = new Headers(options.headers);
    const r =
      options.method === 'POST'
        ? await f.postAdmin(
            path,
            JSON.parse(options.body),
            role,
            h.get('Idempotency-Key'),
            { 'X-CSRF-Token': h.get('X-CSRF-Token') ?? '' },
          )
        : await f.getAdmin(path, role);
    return Response.json(r.body, { status: r.status });
  });
}
test('inventory UI uses real paginated state, next booking, conflict guards and maintenance history', async () => {
  const f = await createAdminReservationFixture();
  try {
    const client = clientFor(f),
      units = await client.units(),
      id = units.items[0].id,
      unit = units.items[0],
      summary = await client.summary(id);
    assert.equal(units.total, 2);
    assert.equal(summary.unit.id, id);
    assert.equal(summary.next.reservation_id, f.bookingId);
    // Existing two-unit hold must not be disabled or crossed by maintenance.
    await assert.rejects(
      client.command(
        'condition',
        id,
        null,
        {
          version: unit.version,
          condition: 'GOOD',
          is_active: false,
          reason: 'Synthetic conflict',
        },
        randomUUID(),
        f.admin.csrf_token,
      ),
      { code: 'INVENTORY_NOT_AVAILABLE' },
    );
    const body = {
      version: unit.version,
      start_date: summary.next.rental_start,
      end_date: summary.next.rental_end,
      reason: 'Synthetic conflicting schedule',
    };
    await assert.rejects(
      client.command(
        'maintenance',
        id,
        null,
        body,
        randomUUID(),
        f.admin.csrf_token,
      ),
      { code: 'INVENTORY_NOT_AVAILABLE' },
    );
    assert.ok((await client.allocations(id)).items.length);
    const create = {
        ...body,
        start_date: '2098-11-05',
        end_date: '2098-11-09',
        reason: 'Synthetic future maintenance',
      },
      key = randomUUID();
    const receipt = await client.command(
      'maintenance',
      id,
      null,
      create,
      key,
      f.admin.csrf_token,
    );
    assert.equal(receipt.version, unit.version + 1);
    const blocks = await client.maintenance(id);
    assert.equal(blocks.items[0].end_date, '2098-11-09');
    const block = blocks.items[0];
    await client.command(
      'cancel-maintenance',
      id,
      block.id,
      { version: block.version, reason: 'Synthetic cancellation' },
      randomUUID(),
      f.admin.csrf_token,
    );
    assert.equal((await client.maintenance(id)).items[0].status, 'CANCELLED');
    assert.deepEqual(
      await client.command(
        'maintenance',
        id,
        null,
        create,
        key,
        f.admin.csrf_token,
      ),
      receipt,
    );
    assert.equal((await client.summary(id)).unit.version, unit.version + 2);
    assert.equal(
      (await client.changes(id)).items[0].action,
      'MAINTENANCE_CANCELLED',
    );
    await assert.rejects(
      client.command(
        'condition',
        id,
        null,
        {
          version: unit.version,
          condition: 'GOOD',
          is_active: false,
          reason: 'Synthetic stale',
        },
        randomUUID(),
        f.admin.csrf_token,
      ),
      { code: 'INVENTORY_VERSION_CONFLICT' },
    );
    assert.equal(
      (await f.getAdmin(`/inventory/${id}/summary`, 'NONE')).status,
      401,
    );
  } finally {
    await f.close();
  }
});
test('private photo attachment is scoped, audited, idempotent, immutable and transaction-safe', async () => {
  const f = await createAdminReservationFixture();
  try {
    const client = clientFor(f),
      id = (await client.units()).items[0].id,
      u = (await client.summary(id)).unit,
      evidence = await f.image(),
      product = await f.image('PRODUCT');
    const body = {
        version: u.version,
        evidence_id: evidence.id,
        caption: 'Actual synthetic unit',
        reason: 'Synthetic physical documentation',
      },
      key = randomUUID();
    const result = await client.command(
      'photo',
      id,
      null,
      body,
      key,
      f.admin.csrf_token,
    );
    assert.equal(result.version, u.version + 1);
    assert.deepEqual(
      await client.command('photo', id, null, body, key, f.admin.csrf_token),
      result,
    );
    const photos = await client.photos(id);
    assert.equal(photos.total, 1);
    assert.equal(photos.items[0].actor_id, f.admin.user_id);
    assert.equal(photos.items[0].evidence_id, evidence.id);
    await assert.rejects(
      client.command(
        'photo',
        id,
        null,
        { ...body, caption: 'Changed' },
        key,
        f.admin.csrf_token,
      ),
      { code: 'IDEMPOTENCY_KEY_REUSED' },
    );
    await assert.rejects(
      client.command(
        'photo',
        id,
        null,
        { ...body, version: result.version, evidence_id: product.id },
        randomUUID(),
        f.admin.csrf_token,
      ),
      { code: 'INVALID_REQUEST' },
    );
    await assert.rejects(
      f.db.pool.query('DELETE FROM lumora.inventory_photos WHERE unit_id=$1', [
        id,
      ]),
      /immutable/,
    );
    await assert.rejects(
      f.db.pool.query(
        "UPDATE lumora.inventory_photos SET caption='changed' WHERE unit_id=$1",
        [id],
      ),
      /immutable/,
    );
    assert.equal(
      (
        await f.postAdmin(
          `/inventory/${id}/photos`,
          { ...body, version: result.version },
          'ADMIN',
          randomUUID(),
          { 'X-CSRF-Token': 'b'.repeat(64) },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await f.db.pool.query(
          "SELECT count(*) FROM lumora.activity_logs WHERE action='INVENTORY_PHOTO_ATTACHED'",
        )
      ).rows[0].count,
      '1',
    );
    const other = await f.image();
    await f.db.pool.query(
      "CREATE FUNCTION lumora.fail_photo_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='INVENTORY_PHOTO_ATTACHED' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_photo_audit BEFORE INSERT ON lumora.activity_logs FOR EACH ROW EXECUTE FUNCTION lumora.fail_photo_audit()",
    );
    await assert.rejects(
      client.command(
        'photo',
        id,
        null,
        { ...body, version: result.version, evidence_id: other.id },
        randomUUID(),
        f.admin.csrf_token,
      ),
    );
    assert.equal((await client.photos(id)).total, 1);
    assert.equal((await client.summary(id)).unit.version, result.version);
  } finally {
    await f.close();
  }
});
test('concurrent photo writers serialize the same unit version without partial duplicate evidence', async () => {
  const f = await createAdminReservationFixture();
  try {
    const client = clientFor(f),
      u = (await client.units()).items[0],
      a = await f.image(),
      b = await f.image();
    const results = await Promise.allSettled(
      [a, b].map((e) =>
        client.command(
          'photo',
          u.id,
          null,
          {
            version: u.version,
            evidence_id: e.id,
            caption: 'Synthetic concurrency',
            reason: 'Synthetic concurrency',
          },
          randomUUID(),
          f.admin.csrf_token,
        ),
      ),
    );
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(
      results.find((r) => r.status === 'rejected').reason.code,
      'INVENTORY_VERSION_CONFLICT',
    );
    assert.equal((await client.photos(u.id)).total, 1);
  } finally {
    await f.close();
  }
});
test('new photo migration replays on empty foundation and refuses populated rollback', async () => {
  const isolated = await createTestDatabase(),
    db = createDatabase(isolated.url),
    dir = await mkdtemp(join(tmpdir(), 'lumora-photo-contract-'));
  try {
    for (const file of await readdir(migrationsDirectory))
      if (file.endsWith('.sql') && file <= '202611090001_inventory_photos.sql')
        await cp(join(migrationsDirectory, file), join(dir, file));
    await migrate(isolated.url, 'up', dir);
    await migrate(isolated.url, 'down', dir);
    assert.equal(
      (
        await db.pool.query(
          "SELECT to_regclass('lumora.inventory_photos') AS name",
        )
      ).rows[0].name,
      null,
    );
    await migrate(isolated.url, 'up', dir);
    assert.deepEqual(await migrate(isolated.url, 'up', dir), []);
    await db.pool.query(
      "INSERT INTO lumora.users(id,email,password_hash,role) VALUES($1,'migration@example.test','not-a-password','OWNER')",
      [randomUUID()],
    );
    await assert.rejects(migrate(isolated.url, 'down', dir), /forward repair/);
  } finally {
    await db.close();
    await isolated.drop();
    await rm(dir, { recursive: true, force: true });
  }
});
