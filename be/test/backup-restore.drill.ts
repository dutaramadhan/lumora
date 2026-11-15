import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAdminReservationFixture } from './support/admin-reservation-fixture.js';
import { createTestDatabase } from './database-harness.js';
import { createDatabase } from '../src/database/pool.js';
import { migrate } from '../scripts/migration-runner.js';

let stage = 'configuration';
function pgTool(executable: string, url: string, args: string[]) {
  const uri = new URL(url);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(uri.hostname));
  assert.match(uri.pathname, /^\/lumora_test_[a-f0-9]{32}$/);
  const bin = process.env.LUMORA_PG_BIN;
  const tool = bin
    ? join(bin, executable + (process.platform === 'win32' ? '.exe' : ''))
    : executable;
  execFileSync(tool, args, {
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      PGHOST: uri.hostname.replace(/^\[|\]$/g, ''),
      PGPORT: uri.port || '5432',
      PGDATABASE: uri.pathname.slice(1),
      PGUSER: decodeURIComponent(uri.username),
      PGPASSWORD: decodeURIComponent(uri.password),
    },
    stdio: 'ignore',
    timeout: 45_000,
    windowsHide: true,
  });
}

async function drill() {
  const admin = new URL(process.env.TEST_DATABASE_ADMIN_URL ?? '');
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(admin.hostname));
  assert.ok(['postgres:', 'postgresql:'].includes(admin.protocol));
  assert.equal(admin.search, '');
  const folder = await mkdtemp(join(tmpdir(), 'lumora-recovery-'));
  try {
    const source = await createAdminReservationFixture();
    try {
      stage = 'seed';
      const { id: evidence } = await source.image();
      const written = await source.postAdmin('/expenses', {
        amount: '9007199254740993',
        category: 'REPAIR',
        spent_at: '2026-01-01T00:00:00Z',
        evidence_id: evidence,
      });
      assert.equal(written.status, 201);
      const target = await createTestDatabase();
      const restored = createDatabase(target.url);
      try {
        const file = join(folder, 'drill.dump');
        stage = 'dump';
        pgTool('pg_dump', source.isolated.url, [
          '--format=custom',
          '--no-owner',
          '--no-acl',
          '--file',
          file,
          '--no-password',
        ]);
        stage = 'restore';
        pgTool('pg_restore', target.url, [
          '--dbname',
          target.name,
          '--single-transaction',
          '--exit-on-error',
          '--no-owner',
          '--no-acl',
          '--no-password',
          file,
        ]);
        stage = 'migration history';
        assert.deepEqual(await migrate(target.url), []);
        stage = 'record reconciliation';
        for (const sql of [
          'SELECT id,role,is_active FROM lumora.users ORDER BY id',
          'SELECT id,status,rental_total::text FROM lumora.reservations ORDER BY id',
          'SELECT * FROM lumora.reservation_payment_totals ORDER BY reservation_id',
          'SELECT * FROM lumora.reservation_units ORDER BY id',
          'SELECT id,md5(original) AS checksum FROM lumora.media_objects ORDER BY id',
          'SELECT id,amount::text,spent_at,evidence_id,created_by FROM lumora.expenses ORDER BY id',
          'SELECT id,actor_id,action,object_type,object_id FROM lumora.activity_logs ORDER BY id',
        ]) {
          const expected = await source.db.pool.query(sql);
          assert.deepEqual(
            (await restored.pool.query(sql)).rows,
            expected.rows,
          );
        }
        assert.equal(await restored.checkReady(), true);
        stage = 'reconciliation health probe';
        const probe = await readFile(
          new URL('../../deploy/reconciliation-health.sql', import.meta.url),
          'utf8',
        );
        assert.deepEqual((await restored.pool.query(probe)).rows, [
          {
            overdue_jobs: '0',
            expired_leases: '0',
            provider_unavailable: '0',
            review_jobs: '0',
          },
        ]);
      } finally {
        await restored.close();
        await target.drop();
      }
    } finally {
      await source.close();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

try {
  await drill();
  console.log('Backup and isolated restore verified');
} catch {
  console.error('Backup/restore drill failed at stage:', stage);
  process.exitCode = 1;
}
