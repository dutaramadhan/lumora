import { loadDatabaseUrl } from '../src/database/config.js';
import { migrate } from './migration-runner.js';

try {
  await migrate(loadDatabaseUrl(process.env));
  console.info(JSON.stringify({ event: 'migrations_applied' }));
} catch {
  // Driver errors may contain URLs, credentials, SQL or identifiers.
  console.error(JSON.stringify({ event: 'migration_failed' }));
  process.exitCode = 1;
}
