import { fileURLToPath } from 'node:url';
import { readdir } from 'node:fs/promises';
import { runner } from 'node-pg-migrate';
import pg from 'pg';

export const migrationsDirectory = fileURLToPath(
  new URL('../migrations/', import.meta.url),
);

export async function migrate(
  databaseUrl: string,
  direction: 'up' | 'down' = 'up',
  dir = migrationsDirectory,
) {
  const files = await readdir(dir);
  if (!files.some((file) => file.endsWith('.sql')))
    throw new Error('Migration SQL artifact is required');
  // Own the client so completion includes awaited socket shutdown. The library's
  // internal client calls end() without awaiting it, racing isolated DB teardown.
  const client = new pg.Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 2000,
    statement_timeout: 30000,
    query_timeout: 35000,
  });
  try {
    await client.connect();
    return await runner({
      dbClient: client,
      dir,
      direction,
      migrationsSchema: 'public',
      migrationsTable: 'schema_migrations',
      schema: 'public',
      checkOrder: true,
      advisoryLockMode: 'fail',
      singleTransaction: true,
      ...(direction === 'down' ? { count: 1 } : {}),
      logger: {
        info: () => {},
        warn: () => {},
        error: () => {},
        debug: () => {},
      },
    });
  } finally {
    await client.end();
  }
}
