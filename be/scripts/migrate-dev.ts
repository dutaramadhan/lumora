import { loadConfig } from '../src/config/environment.js';
import { loadAuthConfig } from '../src/modules/auth/auth.config.js';
import { loadDatabaseUrl } from '../src/database/config.js';
import { migrate } from './migration-runner.js';

try {
  // Only the explicit npm development workflow performs automatic migrations.
  // Validate the full startup configuration before changing the database.
  if (loadConfig(process.env).nodeEnv !== 'development')
    throw new Error('Development workflow required');
  loadAuthConfig(process.env);
  await migrate(loadDatabaseUrl(process.env));
  console.info(JSON.stringify({ event: 'development_migrations_applied' }));
} catch {
  console.error(
    JSON.stringify({
      event: 'development_migration_failed',
      guidance:
        'Check backend configuration and migration status; do not reset the database.',
    }),
  );
  process.exitCode = 1;
}
