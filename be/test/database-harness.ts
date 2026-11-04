import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Every run creates and owns a new database. Never migrate or drop the admin
// URL's database, DATABASE_URL, or a caller-selected existing database.
export async function createTestDatabase() {
  const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
  assert.ok(
    adminUrl,
    'TEST_DATABASE_ADMIN_URL is required for real PostgreSQL tests',
  );
  const name = `lumora_test_${randomUUID().replaceAll('-', '')}`;
  assert.match(name, /^lumora_test_[a-f0-9]{32}$/);
  const admin = new pg.Client({
    connectionString: adminUrl,
    connectionTimeoutMillis: 2000,
  });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
  } catch (error) {
    await admin.end();
    throw error;
  }
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  let dropped = false;
  return {
    url: url.toString(),
    name,
    async drop() {
      if (dropped) return;
      try {
        await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
        dropped = true;
      } finally {
        await admin.end();
      }
    },
  };
}
