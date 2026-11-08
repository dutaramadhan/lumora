import pg from 'pg';
import { createDatabase } from '../src/database/pool.js';
import { migrate } from './migration-runner.js';
import { sandboxDatabaseUrl } from '../src/config/local-sandbox.js';
import { seedLocalSandbox } from './local-sandbox-seed.js';

try {
  if ((process.env.NODE_ENV ?? 'development') !== 'development')
    throw new Error('Development only');
  const target = new URL(sandboxDatabaseUrl(process.env.DATABASE_URL!)),
    admin = new URL(process.env.LOCAL_SANDBOX_ADMIN_URL!);
  if (
    !['127.0.0.1', 'localhost'].includes(target.hostname) ||
    target.hostname !== admin.hostname ||
    target.port !== admin.port ||
    !/^[a-z_][a-z0-9_]{0,62}$/.test(decodeURIComponent(target.username))
  )
    throw new Error('Local admin target required');
  const c = new pg.Client({
    connectionString: admin.href,
    connectionTimeoutMillis: 3000,
  });
  try {
    await c.connect();
    const existing = (
      await c.query("SELECT 1 FROM pg_database WHERE datname='lumora_sandbox'")
    ).rowCount;
    if (!existing)
      await c.query(
        `CREATE DATABASE lumora_sandbox OWNER "${decodeURIComponent(target.username)}"`,
      );
    else {
      const check = createDatabase(target.href);
      try {
        const marker = (
          await check.pool.query(
            "SELECT to_regclass('lumora.local_sandbox_guard') marker",
          )
        ).rows[0];
        if (!marker.marker) throw new Error('Existing unmarked database');
      } finally {
        await check.close();
      }
    }
  } finally {
    await c.end();
  }
  await migrate(target.href);
  const db = createDatabase(target.href);
  try {
    await seedLocalSandbox(db.pool);
  } finally {
    await db.close();
  }
  console.log(
    'Local sandbox prepared. Synthetic data only; normal database unchanged.',
  );
} catch {
  console.error(
    'Sandbox setup failed. Check local admin configuration and dedicated database; no secret values are printed.',
  );
  process.exitCode = 1;
}
