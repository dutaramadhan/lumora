import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';

export const migrationsDirectory = fileURLToPath(
  new URL('../migrations/', import.meta.url),
);

export function migrate(
  databaseUrl: string,
  direction: 'up' | 'down' = 'up',
  dir = migrationsDirectory,
) {
  return runner({
    databaseUrl: {
      connectionString: databaseUrl,
      connectionTimeoutMillis: 2000,
      statement_timeout: 30000,
      query_timeout: 35000,
    },
    dir,
    direction,
    migrationsSchema: 'public',
    migrationsTable: 'schema_migrations',
    schema: 'public',
    checkOrder: true,
    singleTransaction: true,
    ...(direction === 'down' ? { count: 1 } : {}),
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });
}
